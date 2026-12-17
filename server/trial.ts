import type { UserAccount } from './types.ts';

/**
 * The free trial is the 2-day Stripe trial on a new subscription on any
 * recurring tier (Monthly, Quarterly or Annual — Lifetime is one-time, so
 * it has no trial): a card is collected and verified at checkout, access
 * starts immediately, and the first charge happens when the trial ends
 * unless cancelled first. There is no separate no-card claim, so the trial
 * cannot be double-dipped. It is only advertised on the Monthly card;
 * Quarterly and Annual get it silently at checkout.
 */
export const TRIAL_DAYS = 2;

/**
 * Only accounts that have never had membership are eligible: no prior
 * trial (including the retired 24-hour claim trial), no paid subscription
 * or payment, and no imported/legacy, credited, migrated or admin-managed
 * access. Returning subscribers are charged normally.
 */
export function trialEligible(user: UserAccount): boolean {
  return Boolean(
    !user.removalPending &&
      user.subscriptionStatus === 'inactive' &&
      !user.trialClaimedAt &&
      !user.subscribedAt &&
      !user.stripeCustomerId &&
      !user.stripeSubscriptionId &&
      !user.lastPaymentAt &&
      !user.upgradeOrder &&
      !user.migrationEnd &&
      !user.creditUntil &&
      !user.managedAccess &&
      !user.legacyDiscordId &&
      !user.inLdapGroup,
  );
}

/**
 * Checkout on any recurring tier for an eligible account carries the
 * Stripe trial, unless an admin turned the free trial off in settings
 * (stripe.freeTrialEnabled, on by default). Every Plan is recurring, so
 * no plan check is needed; Lifetime is not a Plan and never trials.
 */
export function checkoutTrial(user: UserAccount, enabled = true): boolean {
  return enabled && trialEligible(user);
}

/** A Stripe trial (or a still-running retired claim trial) is live. */
export function trialActive(user: UserAccount, now = Date.now()): boolean {
  return Boolean(
    user.trialClaimedAt &&
      user.trialEndsAt &&
      Date.parse(user.trialEndsAt) > now,
  );
}
