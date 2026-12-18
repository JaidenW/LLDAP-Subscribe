import type { UserAccount } from './types.ts';

/**
 * The free trial is the Stripe trial on a new subscription on any
 * recurring tier (Monthly, Quarterly or Annual — Lifetime is one-time, so
 * it has no trial). Admins configure it in Stripe settings:
 * stripe.freeTrialEnabled (on by default), stripe.freeTrialDays
 * (1–90, default 2) and stripe.freeTrialCardRequiredUpfront (default
 * true: a card is collected and verified at checkout and the first
 * charge lands when the trial ends unless cancelled first; false: no
 * card upfront, and the subscription cancels at trial end unless a card
 * is added to renew). There is no separate no-card claim, so the trial
 * cannot be double-dipped. It is only advertised on the Monthly card;
 * Quarterly and Annual get it silently at checkout.
 */
export const DEFAULT_TRIAL_DAYS = 2;
export const MIN_TRIAL_DAYS = 1;
export const MAX_TRIAL_DAYS = 90;
/** @deprecated Use trialSettings().days; kept as the default length. */
export const TRIAL_DAYS = DEFAULT_TRIAL_DAYS;

export interface TrialSettings {
  enabled: boolean;
  days: number;
  cardRequiredUpfront: boolean;
}

/**
 * Stored settings may predate these fields or hold garbage; anything
 * unusable falls back to the defaults above, finite numbers are rounded
 * and clamped into range.
 */
export function normalizeTrialDays(value: unknown): number {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : NaN;
  if (!Number.isFinite(num)) return DEFAULT_TRIAL_DAYS;
  return Math.max(
    MIN_TRIAL_DAYS,
    Math.min(MAX_TRIAL_DAYS, Math.round(num)),
  );
}

export function trialSettings(
  stripe:
    | {
        freeTrialEnabled?: unknown;
        freeTrialDays?: unknown;
        freeTrialCardRequiredUpfront?: unknown;
      }
    | null
    | undefined,
): TrialSettings {
  return {
    // Only a literal false turns these off (default-on semantics).
    enabled: stripe?.freeTrialEnabled !== false,
    days: normalizeTrialDays(stripe?.freeTrialDays),
    cardRequiredUpfront: stripe?.freeTrialCardRequiredUpfront !== false,
  };
}

/**
 * Stripe Checkout fields for a session, given whether this checkout
 * carries the free trial. Without a card upfront the trial still starts
 * immediately, but Stripe cancels the subscription at trial end if no
 * payment method was added, so it never renews uncharged.
 */
export function trialCheckoutFields(trial: boolean, settings: TrialSettings) {
  if (!trial)
    return {
      payment_method_collection: 'always' as const,
      subscription_data: {},
    };
  return {
    payment_method_collection: settings.cardRequiredUpfront
      ? ('always' as const)
      : ('if_required' as const),
    subscription_data: {
      trial_period_days: settings.days,
      ...(settings.cardRequiredUpfront
        ? {}
        : {
            trial_settings: {
              end_behavior: { missing_payment_method: 'cancel' as const },
            },
          }),
    },
  };
}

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
