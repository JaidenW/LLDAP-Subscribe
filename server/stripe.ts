import { discordService } from './discord.ts';
import Stripe from 'stripe';
import type { UserAccount } from './types.ts';
import { plans, planPrice, type Plan } from '../src/plans.ts';
import { storage } from './storage.ts';
import { syncEngine } from './syncEngine.ts';
import { checkoutTrial, trialCheckoutFields, trialSettings } from './trial.ts';
import {
  LEGACY_PORTAL_TARGET_METADATA,
  LEGACY_PRICE_LOOKUP_PREFIX,
  PORTAL_TARGET_METADATA,
  PRICE_LOOKUP_PREFIX,
  metadataValue,
} from './legacyNames.mjs';

class StripeService {
  private checkoutInProgress = new Set<string>();
  public isOpeningCheckout(id: string) {
    return this.checkoutInProgress.has(id);
  }

  public getStripeClient(): Stripe | null {
    const { secretKey } = storage.getSettings().stripe;
    if (!secretKey) return null;
    return new Stripe(secretKey);
  }

  /**
   * Test Stripe API connection and verify keys
   */
  public async testConnection(): Promise<{
    connected: boolean;
    mode?: 'live' | 'test' | 'direct';
    balance?: string;
    error?: string;
  }> {
    const { stripe } = storage.getSettings();
    if (!stripe.secretKey) {
      if (stripe.directMode) {
        return {
          connected: true,
          mode: 'direct',
          balance:
            'Direct Pay Mode Active (Self-hosted simulation without Stripe account)',
        };
      }
      return { connected: false, error: 'Stripe Secret Key is not configured' };
    }

    try {
      const client = this.getStripeClient();
      if (!client) throw new Error('Stripe client initialization failed');
      const balance = await client.balance.retrieve();
      const isLive = stripe.secretKey.startsWith('sk_live_');
      const availableUSD =
        balance.available.find((b) => b.currency.toLowerCase() === 'usd')
          ?.amount || 0;

      return {
        connected: true,
        mode: isLive ? 'live' : 'test',
        balance: `$${(availableUSD / 100).toFixed(2)} USD`,
      };
    } catch (err: any) {
      return {
        connected: false,
        error: err.message || 'Failed to authenticate with Stripe API',
      };
    }
  }

  /**
   * Create Checkout Session or direct payment
   */
  public async createCheckoutSession(
    userId: string,
    plan: Plan,
    appUrl: string,
  ): Promise<{ url: string; direct: boolean }> {
    return this.withBillingLock(userId, () =>
      this.openCheckout(userId, plan, appUrl),
    );
  }

  public async withBillingLock<T>(id: string, work: () => Promise<T>) {
    if (this.checkoutInProgress.has(id))
      throw new Error('Billing is busy. Please retry shortly.');
    this.checkoutInProgress.add(id);
    try {
      return await work();
    } finally {
      this.checkoutInProgress.delete(id);
    }
  }

  private async openCheckout(userId: string, plan: Plan, appUrl: string) {
    const user = storage.getUser(userId);
    if (!user) {
      throw new Error(`User with ID ${userId} not found`);
    }

    if (user.removalPending) throw new Error('Account deletion is pending.');
    const { stripe } = storage.getSettings();
    const stripeClient = this.getStripeClient();

    // Never-subscribed accounts get the configured Stripe trial on any
    // tier (length and card-upfront from admin settings).
    const trialConfig = trialSettings(stripe);
    const trial = checkoutTrial(user, trialConfig.enabled);
    const trialFields = trialCheckoutFields(trial, trialConfig);
    const offer = Boolean(user.migrationEnd || user.creditUntil);
    if (user.upgradeOrder)
      throw Error('Manage this subscription at Upgrade.Chat.');
    if (user.migrationEnd && plan !== 'monthly')
      throw Error('This offer is for monthly membership.');
    if (
      user.stripeSubscriptionId ||
      (!offer && ['active', 'lifetime'].includes(user.subscriptionStatus))
    )
      throw Error('This account already has a membership.');
    if (stripeClient) {
      const { sub } = await this.findBilling(user);
      if (sub) {
        storage.saveUser({ ...user, stripeSubscriptionId: sub.id });
        throw new Error(
          'This account already has recurring billing. Open Manage subscription to view it.',
        );
      }
    }
    if (
      stripe.directMode &&
      !offer &&
      !user.migrationEnd &&
      !user.creditUntil &&
      !user.pendingDiscount
    ) {
      if (!stripeClient && (user.stripeCustomerId || user.pendingCheckoutId))
        throw new Error(
          'Restore the Stripe connection before starting a new membership.',
        );
      await syncEngine.promoteUser(userId, plan, 'Direct mode');
      return { url: appUrl, direct: true };
    }
    if (!stripeClient || !stripe.webhookSecret)
      throw new Error('Checkout is unavailable.');
    const cycle = plans.find((p) => p.id === plan)!;
    const amountInCents =
      user.migrationPrice?.minor ?? Math.round(planPrice(stripe, plan) * 100);
    const currency = (
      user.migrationPrice?.currency || stripe.currency
    ).toLowerCase();

    const through = Math.max(
      Date.parse(user.creditUntil || '') || 0,
      Date.parse(user.migrationEnd || '') || 0,
    );
    const trialEnd =
      through > Date.now()
        ? Math.max(
            Math.ceil(through / 1000),
            Math.ceil(Date.now() / 1000) + 172900,
          )
        : undefined;
    const terms = [
      plan,
      amountInCents,
      currency,
      user.pendingDiscount?.id,
      through,
      trial
        ? 'trial' +
          trialConfig.days +
          (trialConfig.cardRequiredUpfront ? '-card' : '-nocard')
        : '',
    ].join('/');
    const previousId = user.pendingCheckoutId;
    if (previousId) {
      const previous =
        await stripeClient.checkout.sessions.retrieve(previousId);
      if (previous.status === 'complete')
        throw new Error(
          'Your payment is being confirmed. Refresh your account shortly.',
        );
      if (previous.status === 'open') {
        if (
          previous.metadata?.plan === plan &&
          (previous.metadata?.terms === terms ||
            // Legacy sessions without terms only; a terms mismatch
            // (e.g. trial settings changed) must not reuse the session.
            (!previous.metadata?.terms &&
              !offer &&
              !user.pendingDiscount &&
              previous.amount_total === amountInCents)) &&
          previous.currency === currency &&
          previous.url
        ) {
          return { url: previous.url, direct: false };
        }
        await stripeClient.checkout.sessions.expire(previousId);
      }
    }
    const session = await stripeClient.checkout.sessions.create({
      mode: 'subscription',
      // Card upfront (verified) unless the trial is configured card-free,
      // in which case Stripe cancels at trial end without a card.
      payment_method_collection: trialFields.payment_method_collection,
      subscription_data: {
        metadata: { userId: user.id, plan },
        ...trialFields.subscription_data,
        ...(trialEnd ? { trial_end: trialEnd } : {}),
      },
      ...(user.pendingDiscount
        ? { discounts: [{ coupon: user.pendingDiscount.id }] }
        : {}),
      customer_email: user.email,
      client_reference_id: user.id,
      metadata: {
        userId: user.id,
        terms,
        plan,
      },
      line_items: [
        {
          price_data: {
            currency,
            product_data: {
              name: `${storage.getSettings().branding?.name || "LLDAP-Subscribe"} · ${cycle.label} membership`,
            },
            unit_amount: amountInCents,
            recurring: { interval: 'month', interval_count: cycle.months },
          },
          quantity: 1,
        },
      ],
      success_url: `${appUrl}/?session_id={CHECKOUT_SESSION_ID}&success=true`,
      cancel_url: `${appUrl}/?canceled=true`,
    });

    if (!session.url) throw new Error('Checkout is unavailable.');
    user.pendingCheckoutId = session.id;
    storage.saveUser(user);
    return {
      url: session.url,
      direct: false,
    };
  }

  private async subscriptionIds(user: UserAccount, client: Stripe | null) {
    const ids = new Set<string>();
    if (user.stripeSubscriptionId) ids.add(user.stripeSubscriptionId);
    if (!client || ids.size) return ids;
    const customers = new Set<string>();
    if (user.stripeCustomerId) customers.add(user.stripeCustomerId);
    for await (const customer of client.customers.list({ email: user.email }))
      customers.add(customer.id);
    for (const customer of customers) {
      for await (const session of client.checkout.sessions.list({ customer })) {
        const owned =
          session.client_reference_id === user.id ||
          (session.metadata?.signupId &&
            'usr_' + session.metadata.signupId === user.id);
        if (owned && typeof session.subscription === 'string')
          ids.add(session.subscription);
      }
    }
    return ids;
  }

  public async findBilling(user: UserAccount) {
    const client = this.getStripeClient();
    if (
      !client &&
      (user.stripeSubscriptionId ||
        user.stripeCustomerId ||
        user.pendingCheckoutId ||
        !storage.getSettings().stripe.directMode)
    )
      throw new Error(
        'Billing is temporarily unavailable. Please try again later.',
      );
    const ids = await this.subscriptionIds(user, client);
    let active: Stripe.Subscription | null = null;
    for (const id of ids) {
      const sub = await client!.subscriptions.retrieve(id);
      if (sub.status === 'canceled' || sub.status === 'incomplete_expired')
        continue;
      if (active)
        throw new Error(
          'Multiple subscriptions are linked. Contact support to change your plan.',
        );
      active = sub;
    }
    return { client, sub: active };
  }

  public async billingDetails(userId: string) {
    return this.withBillingLock(userId, () => this.readBilling(userId));
  }
  private async readBilling(userId: string) {
    const user = storage.getUser(userId);
    if (!user || user.removalPending) throw new Error('Account unavailable.');
    if (user.upgradeOrder && !user.stripeSubscriptionId)
      return { kind: 'upgradechat', user, canChange: false };
    if (
      !this.getStripeClient() &&
      !user.stripeSubscriptionId &&
      !user.stripeCustomerId &&
      !user.pendingCheckoutId &&
      !storage.getSettings().stripe.directMode
    )
      return { kind: 'none', user, canChange: false };
    const { sub } = await this.findBilling(user);
    const current = storage.getUser(userId);
    if (!current || current.removalPending)
      throw new Error('Account unavailable.');
    if (sub) {
      const plan = this.billedPlan(sub);
      const end = sub.items.data[0]?.current_period_end;
      const updates: Partial<UserAccount> = { stripeSubscriptionId: sub.id };
      if (current.subscriptionStatus !== 'lifetime' && plan)
        updates.subscriptionPlan = plan;
      if (current.subscriptionStatus !== 'lifetime' && end)
        updates.currentPeriodEnd = new Date(end * 1000).toISOString();
      const member = Object.entries(updates).some(
        ([k, v]) => current[k as keyof UserAccount] !== v,
      )
        ? storage.saveUser({ ...current, ...updates })
        : current;
      return {
        kind: 'stripe',
        user: member,
        plan,
        canChange: this.canSwitch(sub),
      };
    }
    const direct =
      storage.getSettings().stripe.directMode &&
      !current.legacyDiscordId &&
      current.subscriptionStatus === 'active' &&
      !current.stripeSubscriptionId &&
      !current.stripeCustomerId &&
      !current.pendingCheckoutId;
    return {
      kind: direct ? 'direct' : 'none',
      user: current,
      plan: current.subscriptionPlan,
      canChange: direct,
    };
  }

  private canSwitch(sub: Stripe.Subscription) {
    return (
      sub.items.data.length === 1 &&
      !sub.items.has_more &&
      sub.items.data[0].quantity === 1 &&
      ['active', 'trialing'].includes(sub.status) &&
      !sub.cancel_at &&
      !sub.cancel_at_period_end &&
      !sub.schedule
    );
  }

  private billedPlan(sub: Stripe.Subscription) {
    const recurring = sub.items.data[0]?.price?.recurring;
    const months =
      recurring?.interval === 'year'
        ? 12 * recurring.interval_count
        : recurring?.interval === 'month'
          ? recurring.interval_count
          : 0;
    return plans.find((p) => p.months === months)?.id;
  }

  public async changePlan(
    userId: string,
    plan: Plan,
    appUrl: string,
    expectedAmount: number,
    currency: string,
  ) {
    return this.withBillingLock(userId, async () => {
      const settings = storage.getSettings().stripe;
      const amount = Math.round(planPrice(settings, plan) * 100);
      if (
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        amount !== expectedAmount ||
        settings.currency.toLowerCase() !== currency
      )
        throw new Error(
          'The price changed. Refresh your account to review the current price.',
        );
      const user = storage.getUser(userId);
      if (!user || user.removalPending) throw new Error('Account unavailable.');
      if (user.upgradeOrder && !user.stripeSubscriptionId)
        throw Error('Manage this subscription at Upgrade.Chat.');
      const { client, sub } = await this.findBilling(user);
      if (!sub || !client) {
        if (
          !settings.directMode ||
          user.subscriptionStatus !== 'active' ||
          user.stripeCustomerId ||
          user.stripeSubscriptionId ||
          user.pendingCheckoutId
        )
          throw new Error('There is no recurring subscription to change.');
        return {
          user: storage.saveUser({
            ...storage.getUser(userId)!,
            subscriptionPlan: plan,
          }),
        };
      }
      const item = sub.items.data[0];
      if (!this.canSwitch(sub))
        throw new Error(
          'This subscription cannot switch plans right now. Check its billing status or contact support.',
        );
      if (this.billedPlan(sub) === plan)
        throw new Error('You already have this billing cycle.');
      if (sub.currency !== currency)
        throw new Error(
          'Contact support to change the currency of an existing subscription.',
        );
      const tax = item.price.tax_behavior || 'unspecified';
      // Reuse a price created under the legacy lookup key rather than
      // creating a duplicate; new prices get the generic key.
      const key = [PRICE_LOOKUP_PREFIX, plan, currency, amount, tax].join('_');
      const legacyKey = [LEGACY_PRICE_LOOKUP_PREFIX, plan, currency, amount, tax].join('_');
      let [price] = (
        await client.prices.list({
          lookup_keys: [key, legacyKey],
          active: true,
          limit: 2,
        })
      ).data.sort((a, b) =>
        a.lookup_key === key ? -1 : b.lookup_key === key ? 1 : 0,
      );
      if (!price) {
        const cycle = plans.find((p) => p.id === plan)!;
        price = await client.prices.create(
          {
            lookup_key: key,
            product_data: {
              name: (storage.getSettings().branding?.name || 'LLDAP-Subscribe') + ' · ' + cycle.label + ' membership',
            },
            currency,
            unit_amount: amount,
            tax_behavior: tax,
            recurring: { interval: 'month', interval_count: cycle.months },
          },
          { idempotencyKey: 'billing-price-' + key },
        );
      }
      // Keep each portal's permitted destination tied to the exact price the member reviewed.
      let configId: string | undefined;
      for await (const config of client.billingPortal.configurations.list({
        active: true,
      })) {
        if (
          metadataValue(
            config.metadata,
            PORTAL_TARGET_METADATA,
            LEGACY_PORTAL_TARGET_METADATA,
          ) === price.id
        ) {
          configId = config.id;
          if (!config.metadata?.[PORTAL_TARGET_METADATA]) {
            // Migrate a legacy-marked configuration in place; failure only
            // means the legacy key is read again next time.
            await client.billingPortal.configurations
              .update(config.id, {
                metadata: {
                  [PORTAL_TARGET_METADATA]: price.id,
                  [LEGACY_PORTAL_TARGET_METADATA]: '',
                },
              })
              .catch(() => undefined);
          }
          break;
        }
      }
      if (!configId) {
        const config = await client.billingPortal.configurations.create(
          {
            metadata: { [PORTAL_TARGET_METADATA]: price.id },
            features: {
              subscription_update: {
                enabled: true,
                default_allowed_updates: ['price'],
                proration_behavior: 'always_invoice',
                products: [
                  {
                    product:
                      typeof price.product === 'string'
                        ? price.product
                        : price.product.id,
                    prices: [price.id],
                  },
                ],
              },
            },
          },
          { idempotencyKey: 'billing-portal-' + price.id },
        );
        configId = config.id;
      }
      const returnUrl = new URL('/', appUrl).href;
      const session = await client.billingPortal.sessions.create({
        customer:
          typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
        configuration: configId,
        return_url: returnUrl,
        flow_data: {
          type: 'subscription_update_confirm',
          subscription_update_confirm: {
            subscription: sub.id,
            items: [{ id: item.id, price: price.id, quantity: 1 }],
          },
          after_completion: {
            type: 'redirect',
            redirect: { return_url: returnUrl + '?billing=updated' },
          },
        },
      });
      return { url: session.url };
    });
  }

  public async cancelSubscription(userId: string) {
    return this.withBillingLock(userId, () => this.cancelMembership(userId));
  }
  private async cancelMembership(userId: string) {
    const user = storage.getUser(userId);
    if (!user || user.removalPending) throw new Error('Account unavailable.');
    if (user.upgradeOrder && !user.stripeSubscriptionId)
      throw Error('Manage this subscription at Upgrade.Chat.');
    if (user.subscriptionStatus === 'lifetime') {
      const { sub } = await this.findBilling(user);
      if (!sub)
        throw new Error(
          'Lifetime access has no recurring subscription to cancel.',
        );
    }
    await this.stopBilling(user);
    const updated =
      user.subscriptionStatus === 'lifetime'
        ? storage.getUser(userId)!
        : await syncEngine.demoteUser(user.id, 'Canceled in member account');
    updated.pendingCheckoutId = undefined;
    updated.stripeSubscriptionId = undefined;
    updated.currentPeriodEnd = undefined;
    return storage.saveUser(updated);
  }

  public async stopRecurringBilling(user: UserAccount) {
    if (
      !this.getStripeClient() &&
      !user.stripeSubscriptionId &&
      !user.stripeCustomerId &&
      !user.pendingCheckoutId
    )
      return;
    return this.withBillingLock(user.id, () => this.stopBilling(user));
  }
  private async stopBilling(user: UserAccount) {
    const client = this.getStripeClient();
    const ids = new Set<string>();
    if (user.pendingCheckoutId) {
      if (!client)
        throw new Error(
          'Stripe is unavailable. Restore the billing connection and retry.',
        );
      const checkout = await client.checkout.sessions.retrieve(
        user.pendingCheckoutId,
      );
      if (checkout.status === 'open')
        await client.checkout.sessions.expire(checkout.id);
      if (typeof checkout.subscription === 'string')
        ids.add(checkout.subscription);
    }
    for (const id of await this.subscriptionIds(user, client)) ids.add(id);
    if (!client && (ids.size || !storage.getSettings().stripe.directMode))
      throw new Error('Billing is unavailable. Please try again later.');
    for (const id of ids) {
      const sub = await client!.subscriptions.retrieve(id);
      if (sub.status !== 'canceled' && sub.status !== 'incomplete_expired')
        await client!.subscriptions.cancel(id);
    }
  }

  /**
   * Handle incoming Stripe webhook
   */
  public async handleWebhook(
    payload: Buffer | string,
    signature: string,
    paidSignup: (id: string, checkout: string) => Promise<void>,
  ): Promise<any> {
    const { webhookSecret } = storage.getSettings().stripe;
    const stripeClient = this.getStripeClient();
    if (!stripeClient) {
      throw new Error('Stripe is not configured');
    }

    if (!webhookSecret) throw new Error('Webhook signing secret is required');
    const event = stripeClient.webhooks.constructEvent(
      payload,
      signature,
      webhookSecret,
    );

    switch (event.type) {
      case 'checkout.session.expired': {
        const session = event.data.object;
        const signup = storage
          .getSignups()
          .find((s) => s.id === session.metadata?.signupId);
        if (signup && signup.checkoutId === session.id)
          storage.removeSignup(signup.id);
        break;
      }
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.metadata?.signupId) {
          // A trial checkout completes with no payment due yet.
          if (
            session.payment_status === 'paid' ||
            session.payment_status === 'no_payment_required'
          )
            await paidSignup(session.metadata.signupId, session.id);
          break;
        }
        const userId = session.client_reference_id || session.metadata?.userId;
        const plan = session.metadata?.plan;
        if (
          !userId ||
          !(plans.some((p) => p.id === plan) || plan === 'lifetime')
        )
          break;
        const stored = storage.getUser(userId);
        const user = stored ? { ...stored } : undefined;
        if (
          !user ||
          user.id !== userId ||
          user.removalPending ||
          session.payment_status === 'unpaid'
        )
          break;
        let paidThrough: number | undefined;
        if (typeof session.subscription === 'string') {
          if (
            user.stripeSubscriptionId === session.subscription &&
            !user.pendingCheckoutId
          )
            break;
          if (user.pendingCheckoutId && user.pendingCheckoutId !== session.id)
            break;
          const sub = await stripeClient.subscriptions.retrieve(
            session.subscription,
          );
          if (sub.status !== 'active' && sub.status !== 'trialing') break;
          paidThrough =
            sub.status === 'trialing' && sub.trial_end
              ? sub.trial_end
              : sub.items?.data?.[0]?.current_period_end;
          if (sub.status === 'trialing' && sub.trial_end) {
            // Record the one-time trial so it can never be taken again,
            // even after cancelling during the trial.
            user.trialClaimedAt =
              user.trialClaimedAt ||
              new Date(event.created * 1000).toISOString();
            user.trialEndsAt = new Date(sub.trial_end * 1000).toISOString();
          }
          user.stripeSubscriptionId = sub.id;
        }
        if (typeof session.customer === 'string')
          user.stripeCustomerId = session.customer;
        if (
          session.payment_status === 'paid' &&
          (session.amount_total ?? 0) > 0
        ) {
          const paidAt = new Date(event.created * 1000).toISOString();
          if (!user.lastPaymentAt || user.lastPaymentAt <= paidAt) {
            user.lastPaymentAt = paidAt;
            user.lastPaymentAmountMinor = session.amount_total ?? undefined;
            user.lastPaymentCurrency = session.currency ?? undefined;
          }
        }
        user.pendingCheckoutId = undefined;
        if (!user.stripeSubscriptionId) break;
        if (user.migrationEnd || user.creditUntil) {
          await syncEngine.setDirectoryRank(user, 'active');
          user.subscriptionStatus = 'active';
          user.subscriptionPlan = plan as Plan;
          user.inLdapGroup = true;
          if (
            user.discordVerified &&
            user.discordId &&
            storage.getSettings().discord.enabled
          )
            user.hasDiscordRole = await discordService.syncChannelRoles(
              user.discordId,
              'active',
            );
        } else if (user.subscriptionStatus !== 'lifetime') {
          const promoted = await syncEngine.promoteUser(
            userId,
            plan as Plan | 'lifetime',
            'Stripe Checkout',
          );
          user.subscriptionStatus = promoted.subscriptionStatus;
          user.subscriptionPlan = promoted.subscriptionPlan;
          user.subscribedAt = promoted.subscribedAt;
          user.inLdapGroup = promoted.inLdapGroup;
          user.hasDiscordRole = promoted.hasDiscordRole;
          user.currentPeriodEnd = promoted.currentPeriodEnd;
        }
        user.managedAccess = true;
        user.migrationEnd = undefined;
        user.migrationPrice = undefined;
        user.creditUntil = undefined;
        user.pendingDiscount = undefined;
        if (paidThrough && user.subscriptionStatus !== 'lifetime')
          user.currentPeriodEnd = new Date(paidThrough * 1000).toISOString();
        storage.saveUser(user);
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        const user = storage
          .getUsers()
          .find((u) => u.stripeSubscriptionId === sub.id);
        if (user && !user.removalPending) {
          const updated =
            user.subscriptionStatus === 'lifetime'
              ? user
              : await syncEngine.demoteUser(
                  user.id,
                  'Stripe subscription canceled',
                );
          updated.stripeSubscriptionId = undefined;
          updated.currentPeriodEnd = undefined;
          storage.saveUser(updated);
        }
        break;
      }

      case 'customer.subscription.updated': {
        const changed = event.data.object;
        const member = storage
          .getUsers()
          .find((u) => u.stripeSubscriptionId === changed.id);
        if (
          !member ||
          member.removalPending ||
          member.subscriptionStatus === 'lifetime'
        )
          break;
        const sub = await stripeClient.subscriptions.retrieve(changed.id);
        const plan = this.billedPlan(sub);
        const end = sub.items.data[0]?.current_period_end;
        const fresh = storage.getUser(member.id);
        if (
          fresh?.stripeSubscriptionId === sub.id &&
          !fresh.removalPending &&
          fresh.subscriptionStatus !== 'lifetime' &&
          plan &&
          end
        )
          storage.saveUser({
            ...fresh,
            subscriptionPlan: plan,
            currentPeriodEnd: new Date(end * 1000).toISOString(),
          });
        break;
      }

      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const subId = invoice.parent?.subscription_details?.subscription;
        const user = storage
          .getUsers()
          .find((u) => !!subId && u.stripeSubscriptionId === subId);
        if (!user || user.removalPending || typeof subId !== 'string') break;
        const paid = invoice.status_transitions?.paid_at;
        if (event.type === 'invoice.paid' && paid && invoice.amount_paid > 0) {
          const paidAt = new Date(paid * 1000).toISOString();
          if (!user.lastPaymentAt || user.lastPaymentAt <= paidAt) {
            user.lastPaymentAt = paidAt;
            user.lastPaymentAmountMinor = invoice.amount_paid;
            user.lastPaymentCurrency = invoice.currency;
            storage.saveUser(user);
          }
        }
        if (user.subscriptionStatus === 'lifetime') break;
        const sub = await stripeClient.subscriptions.retrieve(subId);
        if (sub.status === 'active' || sub.status === 'trialing') {
          const plan =
            this.billedPlan(sub) || sub.metadata.plan || user.subscriptionPlan;
          if (
            user.subscriptionStatus !== 'active' &&
            plans.some((p) => p.id === plan)
          ) {
            await syncEngine.promoteUser(
              user.id,
              plan as Plan,
              'Stripe renewal',
            );
          }
          if (plans.some((p) => p.id === plan))
            user.subscriptionPlan = plan as Plan;
          const end = sub.items.data[0]?.current_period_end;
          if (end) user.currentPeriodEnd = new Date(end * 1000).toISOString();
          storage.saveUser(user);
        } else if (sub.status === 'past_due' || sub.status === 'unpaid') {
          const plan = user.subscriptionPlan;
          const updated = await syncEngine.demoteUser(
            user.id,
            'Payment overdue',
          );
          updated.subscriptionStatus = 'past_due';
          updated.subscriptionPlan = plan;
          storage.saveUser(updated);
        }
        break;
      }
    }

    return { received: true };
  }
}

export const stripeService = new StripeService();
