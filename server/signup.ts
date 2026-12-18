import { checkOwner, legacyRank } from './legacy.ts';
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import express from 'express';
import type { Request, Response } from 'express';
import { plans, planPrice } from '../src/plans.ts';
import { storage } from './storage.ts';
import { stripeService } from './stripe.ts';
import { trialCheckoutFields, trialSettings } from './trial.ts';
import { lldapService } from './lldap.ts';
import { startSession, subject } from './sessions.ts';
import type { PendingSignup, UserAccount } from './types.ts';
import {
  CHECKOUT_COOKIE,
  LEGACY_CHECKOUT_COOKIE,
  cookieValue,
} from './legacyNames.mjs';

export const signupRouter = express.Router();
class SignupError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const day = 86400000;
const find = (id: string) => storage.getSignups().find((s) => s.id === id);
const byEmail = (email: string) =>
  storage.getSignups().find((s) => s.email === email);
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const sign = (s: PendingSignup, purpose: string) =>
  createHmac('sha256', s.secret).update(purpose).digest('hex');
const invalidLink = () =>
  new SignupError(
    410,
    'Request a fresh setup link, or sign in if you already finished.',
  );
const unavailable =
  'Checkout is temporarily unavailable. Please try again later.';
const locks = new Map<string, Promise<void>>();

// Serialize checkout creation, link delivery and redemption for the same email.
async function withEmail<T>(email: string, work: () => Promise<T>) {
  const previous = locks.get(email);
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(email, current);
  await previous;
  try {
    return await work();
  } finally {
    release();
    if (locks.get(email) === current) locks.delete(email);
  }
}

function origin() {
  const url = new URL(process.env.APP_URL || '');
  if (
    url.protocol !== 'https:' &&
    !(
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(url.hostname)
    )
  )
    throw new Error('Configure the public APP_URL.');
  return url.origin;
}
function capability(s: PendingSignup, purpose: string) {
  return s.id + '.' + purpose + '.' + sign(s, purpose);
}
function emailInput(input: unknown) {
  const email = typeof input === 'string' ? input.toLowerCase().trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    throw new SignupError(400, 'Enter a valid email address.');
  return email;
}
function client() {
  const stripe = stripeService.getStripeClient();
  if (!stripe) throw new SignupError(503, unavailable);
  return stripe;
}
// The trial (any tier) is only for people who have never subscribed. An email
// with any earlier Stripe subscription (even cancelled, even if the local
// account was deleted) is charged normally with no trial.
async function subscribedBefore(email: string) {
  const stripe = client();
  for await (const customer of stripe.customers.list({ email })) {
    for await (const _sub of stripe.subscriptions.list({
      customer: customer.id,
      status: 'all',
      limit: 1,
    }))
      return true;
  }
  return false;
}
async function paid(s: PendingSignup) {
  if (!s.checkoutId)
    throw new SignupError(409, 'Payment has not been confirmed yet.');
  const checkout = await client().checkout.sessions.retrieve(s.checkoutId, {
    expand: ['subscription.latest_invoice'],
  });
  const sub = checkout.subscription;
  const invoice = typeof sub === 'object' && sub?.latest_invoice;
  // A trial checkout completes as 'trialing' with nothing charged yet:
  // access starts now, first charge at trial end (card upfront or not).
  const trialing = typeof sub === 'object' && sub?.status === 'trialing';
  const end =
    typeof sub === 'object' &&
    (trialing && sub.trial_end
      ? sub.trial_end
      : sub?.items.data[0]?.current_period_end);
  const item = typeof sub === 'object' ? sub?.items.data[0] : undefined;
  if (
    checkout.mode !== 'subscription' ||
    checkout.status !== 'complete' ||
    (trialing
      ? checkout.payment_status !== 'no_payment_required' &&
        checkout.payment_status !== 'paid'
      : checkout.payment_status !== 'paid') ||
    checkout.metadata?.signupId !== s.id ||
    checkout.metadata?.plan !== s.plan ||
    (trialing
      ? item?.price?.unit_amount !== s.amount
      : checkout.amount_total !== s.amount) ||
    checkout.currency !== s.currency ||
    checkout.customer_details?.email?.toLowerCase() !== s.email ||
    typeof checkout.customer !== 'string' ||
    !sub ||
    typeof sub !== 'object' ||
    (sub.status !== 'active' && !trialing) ||
    !invoice ||
    typeof invoice !== 'object' ||
    invoice.status !== 'paid' ||
    (!trialing && !invoice.status_transitions.paid_at) ||
    !end ||
    end * 1000 <= Date.now()
  )
    throw new SignupError(
      409,
      'An active subscription could not be confirmed. If you paid, contact support before starting another checkout.',
    );
  const paidAt = invoice.status_transitions.paid_at;
  return {
    stripeCustomerId: checkout.customer,
    stripeSubscriptionId: sub.id,
    subscribedAt: new Date(sub.start_date * 1000).toISOString(),
    currentPeriodEnd: new Date(end * 1000).toISOString(),
    ...(trialing
      ? {
          trialClaimedAt: new Date(sub.start_date * 1000).toISOString(),
          trialEndsAt: new Date(end * 1000).toISOString(),
        }
      : {}),
    ...(paidAt && invoice.amount_paid > 0
      ? {
          lastPaymentAt: new Date(paidAt * 1000).toISOString(),
          lastPaymentAmountMinor: invoice.amount_paid,
          lastPaymentCurrency: invoice.currency,
        }
      : {}),
  };
}

async function sendLink(s: PendingSignup) {
  const issued =
    s.mailIssued && !s.mailSent && Date.now() - s.mailIssued < day
      ? s.mailIssued
      : Date.now();
  const pending = {
    ...s,
    mailIssued: issued,
    mailSent: undefined,
    mailUsed: false,
  };
  storage.saveSignup(pending);
  const url = origin() + '/#setup=' + capability(s, 'mail-' + issued);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
      'Content-Type': 'application/json',
      'Idempotency-Key': s.id + '-' + issued,
    },
    body: JSON.stringify({
      from: process.env.SIGNUP_EMAIL_FROM,
      to: [s.email],
      subject: 'Finish setting up ' + (storage.getSettings().branding?.name || 'LLDAP-Subscribe'),
      text:
        'Your membership has started. Choose your username and password here:\n\n' +
        url +
        '\n\nThis link expires in 24 hours.',
    }),
  });
  if (!response.ok) throw new Error('Setup email delivery failed.');
  storage.saveSignup({ ...pending, mailSent: Date.now() });
}
export async function notifyPaidSignup(id: string, checkout: string) {
  const initial = find(id);
  if (!initial) return;
  await withEmail(initial.email, async () => {
    const s = find(id);
    if (!s || s.mailSent) return;
    if (s.checkoutId && s.checkoutId !== checkout)
      throw new Error('Unexpected checkout session.');
    const associated = { ...s, checkoutId: checkout };
    await paid(associated);
    storage.saveSignup(associated);
    await sendLink(associated);
  });
}
function route(work: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    try {
      await work(req, res);
    } catch (e) {
      res.status(e instanceof SignupError ? e.status : 503).json({
        error:
          e instanceof SignupError
            ? e.message
            : 'The service could not complete your request. Please retry shortly.',
      });
    }
  };
}

signupRouter.post(
  '/legacy',
  route(async (req, res) => {
    const id = subject(req, 'legacy');
    if (!id || !(await legacyRank(id)))
      throw new SignupError(
        403,
        'Use /register in Discord to verify your membership.',
      );
    const email = emailInput(req.body.email);
    await withEmail(email, async () => {
      const prior = storage.getSignups().find((s) => s.legacyDiscordId === id);
      if (prior && prior.email !== email)
        throw new SignupError(409, 'Continue with the email used previously.');
      await checkOwner(id, prior?.username);
      const found = await lldapService.findMembers('mail', email);
      if (
        storage.getUser(email) ||
        found.some(
          (u) =>
            !prior ||
            u.id !== prior.username ||
            (prior.directoryUuid
              ? prior.directoryUuid !== u.uuid
              : u.displayName !==
                'Setup ' + sign(prior, 'directory').slice(0, 32)),
        ) ||
        (byEmail(email) && byEmail(email)?.legacyDiscordId !== id)
      )
        throw new SignupError(
          409,
          'This email already has an account or pending checkout.',
        );
      if (
        storage
          .getSignups()
          .some((s) => s.legacyDiscordId === id && s.email !== email)
      )
        throw new SignupError(409, 'A registration is already pending.');
      const s = prior || {
        id: randomUUID(),
        email,
        plan: 'monthly' as const,
        currency: '',
        amount: 0,
        created: Date.now(),
        secret: randomBytes(32).toString('hex'),
        browserHash: '',
        legacyDiscordId: id,
      };
      storage.saveSignup(s);
      startSession(req, res, 'setup', s.id);
      res.json({ email, username: s.username || '' });
    });
  }),
);

signupRouter.post(
  '/checkout',
  route(async (req, res) => {
    const email = emailInput(req.body?.email);
    const cycle = plans.find((p) => p.id === req.body?.plan);
    if (!cycle) throw new SignupError(400, 'Choose a billing cycle.');
    const settings = storage.getSettings().stripe;
    if (
      settings.directMode ||
      !settings.webhookSecret ||
      !settings.secretKey ||
      !process.env.RESEND_API_KEY ||
      !process.env.SIGNUP_EMAIL_FROM
    )
      throw new SignupError(503, unavailable);
    const appUrl = origin();
    const stripe = client();
    const existing = cookieValue(req.headers.cookie || '', [
      CHECKOUT_COOKIE,
      LEGACY_CHECKOUT_COOKIE,
    ]);
    const browser =
      existing && /^[a-f0-9]{64}$/.test(existing)
        ? existing
        : randomBytes(32).toString('hex');
    res.clearCookie(LEGACY_CHECKOUT_COOKIE, { path: '/api/signup' });
    res.cookie(CHECKOUT_COOKIE, browser, {
      httpOnly: true,
      sameSite: 'lax',
      secure: appUrl.startsWith('https:'),
      path: '/api/signup',
      maxAge: day,
    });
    await withEmail(email, async () => {
      if (storage.getUser(email))
        throw new SignupError(
          409,
          'This email already has an account. Sign in to manage your subscription.',
        );
      let s = byEmail(email);
      if (s?.legacyDiscordId)
        throw new SignupError(
          409,
          'Continue your registration through Discord.',
        );
      const amount = Math.round(planPrice(settings, cycle.id) * 100);
      if (!Number.isSafeInteger(amount) || amount <= 0)
        throw new SignupError(503, unavailable);
      // Any recurring tier trials for a never-subscribed email; it is
      // only advertised on the Monthly card. Length and card-upfront
      // come from admin settings.
      const trialConfig = trialSettings(settings);
      const trial =
        trialConfig.enabled && !(await subscribedBefore(email));
      const trialFields = trialCheckoutFields(trial, trialConfig);
      const trialTerms = trial
        ? trialConfig.days +
          (trialConfig.cardRequiredUpfront ? '-card' : '-nocard')
        : '';
      // A process can stop after Stripe accepted a checkout but before its ID reached disk.
      if (s && !s.checkoutId && Date.now() - s.created >= 60000) {
        let recovered: string | undefined;
        for await (const item of stripe.checkout.sessions.list({
          created: {
            gte: Math.floor(s.created / 1000) - 5,
            lte: Math.ceil(s.created / 1000) + 1860,
          },
        })) {
          if (item.metadata?.signupId === s.id) {
            recovered = item.id;
            break;
          }
        }
        if (recovered) {
          s = { ...s, checkoutId: recovered };
          storage.saveSignup(s);
        } else {
          storage.removeSignup(s.id);
          s = undefined;
        }
      }
      if (s?.checkoutId) {
        const previous = await stripe.checkout.sessions.retrieve(s.checkoutId);
        if (previous.status === 'complete')
          throw new SignupError(
            409,
            'Checkout is complete. Use “Already paid? Finish setup” to continue.',
          );
        if (previous.status === 'open') {
          if (s.browserHash !== digest(browser))
            throw new SignupError(
              409,
              'Checkout is already open. Return to the original browser or try again in 30 minutes.',
            );
          if (
            s.plan === cycle.id &&
            s.amount === amount &&
            s.currency === settings.currency.toLowerCase() &&
            (previous.metadata?.trial === '1') === trial &&
            (previous.metadata?.trialTerms || '') === trialTerms &&
            previous.url
          ) {
            res.json({ url: previous.url });
            return;
          }
          await stripe.checkout.sessions.expire(s.checkoutId);
        }
        storage.removeSignup(s.id);
        s = undefined;
      }
      if (!s) {
        if ((await lldapService.findMembers('mail', email)).length)
          throw new SignupError(
            409,
            'This email already has an account. Sign in to manage your subscription.',
          );
        s = {
          id: randomUUID(),
          email,
          plan: cycle.id,
          amount,
          currency: settings.currency.toLowerCase(),
          browserHash: digest(browser),
          secret: randomBytes(32).toString('hex'),
          created: Date.now(),
        };
        storage.saveSignup(s);
      }
      // Retry exactly the original Stripe request if the response was interrupted.
      const original = plans.find((p) => p.id === s.plan)!;
      const metadata = {
        signupId: s.id,
        plan: s.plan,
        ...(trial ? { trial: '1', trialTerms } : {}),
      };
      const customer = await stripe.customers.create(
        { email: s.email, metadata: { signupId: s.id } },
        { idempotencyKey: 'signup-customer-' + s.id },
      );
      const checkout = await stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          allowed_payment_method_types: ['card'],
          // Card upfront (verified) unless the trial is configured
          // card-free, in which case Stripe cancels at trial end
          // without a card.
          payment_method_collection: trialFields.payment_method_collection,
          customer: customer.id,
          client_reference_id: s.id,
          metadata,
          subscription_data: {
            metadata,
            ...trialFields.subscription_data,
          },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: s.currency,
                unit_amount: s.amount,
                product_data: {
                  name: (storage.getSettings().branding?.name || 'LLDAP-Subscribe') + ' · ' + original.label + ' membership',
                },
                recurring: {
                  interval: 'month',
                  interval_count: original.months,
                },
              },
            },
          ],
          expires_at: Math.ceil(s.created / 1000) + 1860,
          success_url: appUrl + '/#setup=' + capability(s, 'return'),
          cancel_url: appUrl + '/',
        },
        // Trial terms in the key: a settings change must not replay a
        // session created under different trial parameters.
        { idempotencyKey: 'signup-' + s.id + '-' + (trialTerms || 'paid') },
      );
      storage.saveSignup({ ...s, checkoutId: checkout.id });
      if (
        s.browserHash !== digest(browser) ||
        !checkout.url ||
        s.plan !== cycle.id
      )
        throw new SignupError(
          409,
          'Please retry checkout from the original browser.',
        );
      res.json({ url: checkout.url });
    });
  }),
);

signupRouter.post(
  '/recover',
  route(async (req, res) => {
    const email = emailInput(req.body?.email);
    await withEmail(email, async () => {
      const s = byEmail(email);
      if (
        !s?.checkoutId ||
        (Date.now() - (s.mailSent || 0) < 60000 && !s.mailUsed)
      )
        return;
      try {
        await paid(s);
      } catch (e) {
        if (e instanceof SignupError && e.status === 409) return;
        throw e;
      }
      await sendLink(s);
    });
    res.json({ success: true });
  }),
);

signupRouter.post(
  '/exchange',
  route(async (req, res) => {
    const [id, purpose, mac] = String(req.body?.token || '').split('.');
    const initial = find(id);
    if (!initial || !/^[a-f0-9]{64}$/.test(mac || '')) throw invalidLink();
    await withEmail(initial.email, async () => {
      const s = find(id);
      if (
        !s ||
        !timingSafeEqual(Buffer.from(mac), Buffer.from(sign(s, purpose)))
      )
        throw invalidLink();
      const same = subject(req, 'setup') === id;
      if (
        purpose === 'return'
          ? (s.linkUsed && !same) || Date.now() - s.created > day
          : !s.mailIssued ||
            purpose !== 'mail-' + s.mailIssued ||
            (s.mailUsed && !same) ||
            Date.now() - s.mailIssued > day
      )
        throw invalidLink();
      await paid(s);
      storage.saveSignup(
        purpose === 'return'
          ? { ...s, linkUsed: true }
          : { ...s, mailUsed: true },
      );
      startSession(req, res, 'setup', id);
      res.json({ email: s.email, username: s.username || '' });
    });
  }),
);

signupRouter.get(
  '/status',
  route(async (req, res) => {
    const s = find(subject(req, 'setup') || '');
    res.json(s ? { email: s.email, username: s.username || '' } : {});
  }),
);

signupRouter.post(
  '/finish',
  route(async (req, res) => {
    const initial = find(subject(req, 'setup') || '');
    if (!initial) throw invalidLink();
    const username = String(req.body?.username || '')
      .trim()
      .toLowerCase();
    const password = req.body?.password;
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(username))
      throw new SignupError(
        400,
        'Use up to 64 letters, numbers, dots, hyphens or underscores. Start with a letter or number.',
      );
    if (
      typeof password !== 'string' ||
      password.length < 8 ||
      password.length > 256
    )
      throw new SignupError(
        400,
        'Use a password between 8 and 256 characters.',
      );
    await withEmail(initial.email, async () => {
      let s = find(initial.id);
      if (!s) throw invalidLink();
      const taken = () =>
        new SignupError(
          409,
          'That username is taken. Choose another. Your payment is saved.',
        );
      const settings = storage.getSettings();
      if (s.username && s.username !== username)
        throw new SignupError(
          409,
          'Continue with the username ' + s.username + '.',
        );
      if (storage.getUser(s.email))
        throw new SignupError(
          409,
          'An account already uses this email. Contact support to link your payment.',
        );
      let rank: 'lifetime' | 'active' | null = null;
      if (s.legacyDiscordId) {
        if (
          subject(req, 'legacy') !== s.legacyDiscordId ||
          !(rank = await legacyRank(s.legacyDiscordId))
        )
          throw new SignupError(
            403,
            'Verify your Discord membership again with /register.',
          );
        await checkOwner(s.legacyDiscordId, s.username);
      }
      const billing = rank ? {} : await paid(s);
      const marker = 'Setup ' + sign(s, 'directory').slice(0, 32);
      let [directory] = await lldapService.findMembers('uid', username);
      if (
        storage.getUser(username) ||
        [
          settings.bootstrapAdmin.username,
          lldapService.getCleanUsername(settings.lldap.adminUser),
        ].some((n) => n.toLowerCase() === username) ||
        storage
          .getSignups()
          .some((other) => other.id !== s!.id && other.username === username)
      )
        throw taken();
      if (
        directory &&
        (s.directoryUuid
          ? directory.uuid !== s.directoryUuid
          : directory.displayName !== marker)
      ) {
        if (!s.directoryUuid && s.username)
          storage.saveSignup({ ...s, username: undefined });
        throw taken();
      }
      if (!directory && s.directoryUuid)
        throw new SignupError(
          409,
          'Your directory account changed. Contact support to finish setup.',
        );
      s = { ...s, username };
      storage.saveSignup(s);
      if (!directory) {
        await lldapService.createUser(
          username,
          s.email,
          marker,
          s.legacyDiscordId,
        );
        [directory] = await lldapService.findMembers('uid', username);
      }
      if (
        !directory?.uuid ||
        directory.email.toLowerCase() !== s.email ||
        (s.directoryUuid
          ? directory.uuid !== s.directoryUuid
          : directory.displayName !== marker)
      )
        throw new Error('Directory account could not be confirmed.');
      s = { ...s, directoryUuid: directory.uuid };
      storage.saveSignup(s);
      await lldapService.updateMemberProfile(username, s.email, username, true);
      await lldapService.setMemberPassword(username, password);
      const group =
        rank === 'lifetime'
          ? settings.lldap.lifetimeGroupId
          : settings.lldap.subscribersGroupId;
      if (
        !directory.groups.some(
          (g) =>
            g.displayName.toLowerCase() === group.toLowerCase() ||
            String(g.id) === group,
        ) &&
        !(await lldapService.addUserToGroup(username, group))
      )
        throw new Error('Membership group unavailable.');
      const now = new Date().toISOString();
      const user: UserAccount = {
        id: 'usr_' + s.id,
        username,
        email: s.email,
        displayName: username,
        isAdmin: false,
        groups: [group],
        directoryUuid: directory.uuid,
        legacyRoleManaged: !!s.legacyDiscordId,
        legacyDiscordId: s.legacyDiscordId,
        discordId: s.legacyDiscordId,
        discordVerified: !!s.legacyDiscordId,
        subscriptionStatus: rank || 'active',
        subscriptionPlan: rank === 'lifetime' ? 'lifetime' : s.plan,
        inLdapGroup: true,
        hasDiscordRole: false,
        createdAt: now,
        updatedAt: now,
        ...billing,
      };
      storage.removeSignup(s.id, user);
      startSession(req, res, 'member', user.id);
      res.status(201).json({ user });
    });
  }),
);
