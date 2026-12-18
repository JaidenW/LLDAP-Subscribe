import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Stripe from 'stripe';

// Every recurring tier carries a Stripe trial for never-subscribed
// people only (advertised only on the Monthly card): length and
// card-upfront are admin settings (default 2 days, card collected up
// front), access immediately, first charge when the trial ends.
test('configurable trial on any tier: eligibility, checkout params, no double-dip', async (t) => {
  const base = mkdtempSync(resolve('.trial-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  cpSync('server', join(base, 'server'), { recursive: true });
  cpSync('server.ts', join(base, 'server.ts'));
  mkdirSync(join(base, 'src'));
  for (const file of ['plans.ts', 'branding.ts', 'memberApps.ts'])
    cpSync(join('src', file), join(base, 'src', file));
  Object.assign(process.env, {
    APP_URL: 'http://localhost',
    NODE_ENV: 'production',
    RESEND_API_KEY: 'fixture',
    SIGNUP_EMAIL_FROM: 'test@example.test',
  });
  const load = (p) => import(pathToFileURL(join(base, p)).href);
  const { storage } = await load('server/storage.ts');
  const { stripeService } = await load('server/stripe.ts');
  const { lldapService: directory } = await load('server/lldap.ts');
  const { createApp } = await load('server.ts');
  storage.updateSettings({
    stripe: {
      ...storage.getSettings().stripe,
      directMode: false,
      secretKey: 'sk_test_fixture',
      webhookSecret: 'fixture-signing-key',
    },
  });

  const members = new Map();
  const addMember = (username, extra = {}) => {
    members.set(username, {
      id: username,
      uuid: 'uuid-' + username,
      email: username + '@example.test',
      displayName: username,
      groups: [],
      password: 'fixture-password',
    });
    storage.saveUser({
      id: 'usr-' + username,
      username,
      email: username + '@example.test',
      displayName: username,
      groups: [],
      subscriptionStatus: 'inactive',
      subscriptionPlan: 'none',
      inLdapGroup: false,
      hasDiscordRole: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...extra,
    });
  };
  addMember('newcomer');
  addMember('newquarter');
  addMember('newannual');
  addMember('toggleoff');
  // The free trial defaults on: 2 days, card required upfront.
  assert.equal(storage.getSettings().stripe.freeTrialEnabled, true);
  assert.equal(storage.getSettings().stripe.freeTrialDays, 2);
  assert.equal(storage.getSettings().stripe.freeTrialCardRequiredUpfront, true);
  addMember('returning', {
    subscribedAt: '2025-01-01T00:00:00.000Z',
    lastPaymentAt: '2025-01-01T00:00:00.000Z',
  });
  addMember('trialed', {
    trialClaimedAt: '2025-01-01T00:00:00.000Z',
    trialEndsAt: '2025-01-02T00:00:00.000Z',
  });

  const sessions = [];
  const stripe = new Stripe('sk_test_fixture');
  stripeService.getStripeClient = () => ({
    webhooks: stripe.webhooks,
    customers: {
      create: async (args) => ({ id: 'cus_' + args.email, email: args.email }),
      list: async function* ({ email }) {
        if (email === 'wasmember@example.test')
          yield { id: 'cus_prior', email };
      },
    },
    subscriptions: {
      list: async function* ({ customer }) {
        if (customer === 'cus_prior') yield { id: 'sub_prior' };
      },
      retrieve: async (id) => sessions.find((s) => s.subscription?.id === id)?.subscription,
    },
    checkout: {
      sessions: {
        create: async (args) => {
          const session = {
            ...args,
            id: 'cs_' + sessions.length,
            url: 'https://checkout.example.test/' + sessions.length,
            status: 'open',
            payment_status: 'unpaid',
            customer_details: { email: args.customer_email || '' },
            customer: args.customer || 'cus_fixture',
            amount_total: args.line_items[0].price_data.unit_amount,
            currency: args.line_items[0].price_data.currency,
          };
          sessions.push(session);
          return session;
        },
        retrieve: async (id) => sessions.find((s) => s.id === id),
        expire: async (id) => {
          sessions.find((s) => s.id === id).status = 'expired';
        },
        list: async function* () {},
      },
    },
  });
  directory.findMembers = async (field, value) =>
    [...members.values()].filter(
      (m) => (field === 'uid' ? m.id : m.email) === value,
    );
  directory.createUser = async (id, email, displayName) => {
    members.set(id, { id, email, displayName, uuid: 'uuid-' + id, groups: [] });
  };
  directory.updateMemberProfile = async (id, email, displayName) =>
    Object.assign(members.get(id), { email, displayName });
  directory.setMemberPassword = async (id, password) => {
    members.get(id).password = password;
  };
  directory.addUserToGroup = async (id, group) => {
    members.get(id).groups.push({ id: 3, displayName: group });
    return true;
  };
  directory.removeUserFromGroup = async () => true;
  directory.verifyUserCredentials = async (name, password) =>
    members.get(name)?.password === password ? storage.getUser(name) : null;
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const messages = [];
  globalThis.fetch = async (url, options) => {
    if (url === 'https://api.resend.com/emails') {
      messages.push(JSON.parse(options.body));
      return new Response('{}', { status: 200 });
    }
    throw Error('Unexpected external request');
  };

  // Advertised only on the Monthly card: one trial note, Monthly-guarded.
  const picker = readFileSync('src/components/PlanPicker.tsx', 'utf8');
  assert.equal(picker.match(/plan-trial-note/g).length, 1);
  assert.match(picker, /plan\.id === 'monthly' &&[\s\S]*?plan-trial-note/);
  // Copy follows the configured length/card setting, never hardcoded.
  assert.match(picker, /config\.freeTrialDays/);
  assert.match(picker, /config\.freeTrialCardRequiredUpfront/);
  assert.doesNotMatch(picker, /2-day free trial/);

  const app = await createApp();
  const server = await new Promise((resolvePromise) => {
    const http = app.listen(0, '127.0.0.1', () => resolvePromise(http));
  });
  t.after(() => new Promise((done) => server.close(done)));
  const url = 'http://127.0.0.1:' + server.address().port;
  async function post(endpoint, payload, cookie = '') {
    const response = await realFetch(url + '/api/' + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify(payload),
    });
    return {
      status: response.status,
      body: await response.json().catch(() => ({})),
      // Sessions clear the legacy cookie before setting the generic one;
      // take the first cookie with a value, not the empty clear.
      cookie:
        response.headers
          .getSetCookie()
          .map((value) => value.split(';')[0])
          .find((value) => value.slice(value.indexOf('=') + 1)) || cookie,
    };
  }
  const login = async (username) => {
    const result = await post('user/login', {
      usernameOrEmail: username,
      password: 'fixture-password',
    });
    assert.equal(result.status, 200);
    return result.cookie;
  };

  // The retired no-card claim path is gone.
  const newcomerCookie = await login('newcomer');
  assert.notEqual(
    (await post('user/claim-trial', { userId: 'usr-newcomer' }, newcomerCookie)).status,
    200,
  );

  // Public Monthly signup for a new email: 2-day trial, card always collected.
  const monthly = await post('signup/checkout', {
    email: 'fresh@example.test',
    plan: 'monthly',
  });
  assert.equal(monthly.status, 200);
  const trialSession = sessions.at(-1);
  assert.equal(trialSession.subscription_data.trial_period_days, 2);
  assert.equal(trialSession.subscription_data.trial_settings, undefined);
  assert.equal(trialSession.payment_method_collection, 'always');
  assert.equal(trialSession.metadata.trial, '1');
  assert.equal(trialSession.metadata.trialTerms, '2-card');

  // Public Quarterly and Annual signups trial silently too.
  for (const [email, plan] of [
    ['quarter@example.test', 'quarterly'],
    ['annual@example.test', 'annual'],
  ]) {
    assert.equal((await post('signup/checkout', { email, plan })).status, 200);
    assert.equal(sessions.at(-1).subscription_data.trial_period_days, 2);
    assert.equal(sessions.at(-1).payment_method_collection, 'always');
    assert.equal(sessions.at(-1).metadata.trial, '1');
  }

  // Email with an earlier Stripe subscription: charged normally, no trial.
  assert.equal(
    (await post('signup/checkout', { email: 'wasmember@example.test', plan: 'monthly' })).status,
    200,
  );
  assert.equal(sessions.at(-1).subscription_data.trial_period_days, undefined);

  // Completing the trial checkout grants access with nothing charged yet.
  const now = Math.floor(Date.now() / 1000);
  const trialEnd = now + 2 * 86400;
  Object.assign(trialSession, {
    status: 'complete',
    payment_status: 'no_payment_required',
    amount_total: 0,
    customer_details: { email: 'fresh@example.test' },
    subscription: {
      status: 'trialing',
      id: 'sub_trial',
      start_date: now,
      trial_end: trialEnd,
      items: {
        data: [
          {
            current_period_end: trialEnd,
            price: { unit_amount: 1999, currency: 'usd' },
          },
        ],
      },
      latest_invoice: {
        status: 'paid',
        amount_paid: 0,
        currency: 'usd',
        status_transitions: { paid_at: now },
      },
    },
  });
  const token = trialSession.success_url.split('#setup=')[1];
  const setup = await post('signup/exchange', { token });
  assert.equal(setup.status, 200);
  const finished = await post(
    'signup/finish',
    { username: 'freshmember', password: 'fixture-password' },
    setup.cookie,
  );
  assert.equal(finished.status, 201);
  assert.equal(finished.body.user.subscriptionStatus, 'active');
  assert.equal(finished.body.user.subscriptionPlan, 'monthly');
  assert.equal(finished.body.user.trialEndsAt, new Date(trialEnd * 1000).toISOString());
  assert.ok(finished.body.user.trialClaimedAt);
  assert.equal(finished.body.user.lastPaymentAt, undefined);

  // Existing never-subscribed account subscribing Monthly gets the trial.
  assert.equal(
    (await post('user/subscribe', { userId: 'usr-newcomer', plan: 'monthly' }, newcomerCookie)).status,
    200,
  );
  assert.equal(sessions.at(-1).subscription_data.trial_period_days, 2);
  assert.equal(sessions.at(-1).payment_method_collection, 'always');

  // Existing never-subscribed accounts trial on Quarterly and Annual too.
  for (const [username, plan] of [
    ['newquarter', 'quarterly'],
    ['newannual', 'annual'],
  ]) {
    const cookie = await login(username);
    assert.equal(
      (await post('user/subscribe', { userId: 'usr-' + username, plan }, cookie)).status,
      200,
    );
    assert.equal(sessions.at(-1).subscription_data.trial_period_days, 2);
    assert.equal(sessions.at(-1).payment_method_collection, 'always');
  }

  // Returning and already-trialed accounts are charged normally, any tier.
  for (const [username, plan] of [
    ['returning', 'quarterly'],
    ['trialed', 'annual'],
  ]) {
    const cookie = await login(username);
    assert.equal(
      (await post('user/subscribe', { userId: 'usr-' + username, plan }, cookie)).status,
      200,
    );
    assert.equal(sessions.at(-1).subscription_data.trial_period_days, undefined);
  }

  // Public config advertises the trial while it is on.
  const configOn = await (await realFetch(url + '/api/public-config')).json();
  assert.equal(configOn.freeTrialEnabled, true);
  assert.equal(configOn.freeTrialDays, 2);
  assert.equal(configOn.freeTrialCardRequiredUpfront, true);

  // Admin reconfigures the trial: 7 days, card only required to renew.
  // Out-of-range/garbage lengths normalize instead of reaching Stripe.
  storage.updateSettings({
    stripe: { ...storage.getSettings().stripe, freeTrialDays: 999 },
  });
  assert.equal(storage.getSettings().stripe.freeTrialDays, 90);
  storage.updateSettings({
    stripe: { ...storage.getSettings().stripe, freeTrialDays: 'junk' },
  });
  assert.equal(storage.getSettings().stripe.freeTrialDays, 2);
  storage.updateSettings({
    stripe: {
      ...storage.getSettings().stripe,
      freeTrialDays: 7,
      freeTrialCardRequiredUpfront: false,
    },
  });
  const configNoCard = await (await realFetch(url + '/api/public-config')).json();
  assert.equal(configNoCard.freeTrialDays, 7);
  assert.equal(configNoCard.freeTrialCardRequiredUpfront, false);

  // Public signup: 7-day trial, no card upfront, cancels at trial end
  // if no payment method was added.
  assert.equal(
    (await post('signup/checkout', { email: 'nocard@example.test', plan: 'monthly' })).status,
    200,
  );
  assert.equal(sessions.at(-1).subscription_data.trial_period_days, 7);
  assert.equal(sessions.at(-1).payment_method_collection, 'if_required');
  assert.deepEqual(sessions.at(-1).subscription_data.trial_settings, {
    end_behavior: { missing_payment_method: 'cancel' },
  });
  assert.equal(sessions.at(-1).metadata.trialTerms, '7-nocard');

  // Existing never-subscribed account gets the same configured trial.
  addMember('nocard');
  const nocardCookie = await login('nocard');
  assert.equal(
    (await post('user/subscribe', { userId: 'usr-nocard', plan: 'annual' }, nocardCookie)).status,
    200,
  );
  assert.equal(sessions.at(-1).subscription_data.trial_period_days, 7);
  assert.equal(sessions.at(-1).payment_method_collection, 'if_required');
  assert.deepEqual(sessions.at(-1).subscription_data.trial_settings, {
    end_behavior: { missing_payment_method: 'cancel' },
  });

  // Eligibility is unchanged in no-card mode: returning accounts are
  // still charged normally with a card collected.
  const returningCookie = await login('returning');
  assert.equal(
    (await post('user/subscribe', { userId: 'usr-returning', plan: 'monthly' }, returningCookie)).status,
    200,
  );
  assert.equal(sessions.at(-1).subscription_data.trial_period_days, undefined);
  assert.equal(sessions.at(-1).payment_method_collection, 'always');

  // Admin turns the trial off: note hidden via public config, and both
  // public signup and existing-account checkout charge normally, any tier.
  storage.updateSettings({
    stripe: { ...storage.getSettings().stripe, freeTrialEnabled: false },
  });
  const configOff = await (await realFetch(url + '/api/public-config')).json();
  assert.equal(configOff.freeTrialEnabled, false);
  assert.equal(
    (await post('signup/checkout', { email: 'notrial@example.test', plan: 'quarterly' })).status,
    200,
  );
  assert.equal(sessions.at(-1).subscription_data.trial_period_days, undefined);
  assert.equal(sessions.at(-1).metadata.trial, undefined);
  const toggleCookie = await login('toggleoff');
  assert.equal(
    (await post('user/subscribe', { userId: 'usr-toggleoff', plan: 'monthly' }, toggleCookie)).status,
    200,
  );
  assert.equal(sessions.at(-1).subscription_data.trial_period_days, undefined);
});
