import './member-apps.css';
import './member-portal.css';
import { MemberApps } from './MemberApps';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Avatar,
  MemberProfile,
  profileRequest,
  type Profile,
} from './MemberProfile';
import {
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  CreditCard,
  KeyRound,
  LoaderCircle,
  MessageCircle,
  Play,
  UserRound,
  X,
} from 'lucide-react';
import type { PublicConfig, UserAccount } from '../types';
import { hasPlanPrice, planPrice, plans, type Plan } from '../plans';
import { ContinueButton, PlanPicker } from './PlanPicker';

type Sheet = 'details' | 'password' | 'discord' | 'cancel' | 'billing';

function dateLabel(value?: string, compact = false) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        ...(compact ? {} : { day: 'numeric' }),
      })
    : '';
}

function SettingRow({
  icon,
  title,
  detail,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="portal-setting" onClick={onClick}>
      <span className="portal-row-icon">{icon}</span>
      <span className="portal-setting-label">
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
      <ChevronRight size={17} aria-hidden="true" />
    </button>
  );
}

export function UserPortal({
  currentUser: user,
  config,
  selected,
  onSelect,
  onLoginSuccess,
}: {
  currentUser: UserAccount;
  config: PublicConfig | null;
  selected: Plan;
  onSelect: (plan: Plan) => void;
  onLoginSuccess: (user: UserAccount) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [sheetError, setSheetError] = useState('');
  type Billing = {
    kind: 'stripe' | 'direct' | 'none' | 'upgradechat';
    canChange: boolean;
    plan?: UserAccount['subscriptionPlan'];
  };
  const [billing, setBilling] = useState<Billing | null>(null);
  const [newPlan, setNewPlan] = useState<Plan>('monthly');
  const [billingAttempt, setBillingAttempt] = useState(0);
  useEffect(() => {
    if (sheet !== 'billing') return;
    let current = true;
    setBilling(null);
    setSheetError('');
    async function loadBilling() {
      try {
        const res = await fetch('/api/user/billing-details', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: user.id }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load billing.');
        if (!current) return;
        setBilling(data);
        setNewPlan(plans.find((p) => p.id === data.plan)?.id || 'monthly');
        onLoginSuccess(data.user);
      } catch (e) {
        if (current)
          setSheetError(
            e instanceof Error ? e.message : 'Could not load billing.',
          );
      }
    }
    void loadBilling();
    return () => {
      current = false;
    };
  }, [sheet, billingAttempt, user.id, onLoginSuccess]);
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get('billing') !== 'updated') return;
    url.searchParams.delete('billing');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    setSheet('billing');
  }, []);
  const dialog = useRef<HTMLDialogElement>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState('');
  const [profileAttempt, setProfileAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setProfileError('');
    const refreshProfile = () => profileRequest(user.id, 'read')
      .then((data) => {
        if (current) setProfile(data.profile);
      })
      .catch((error) => {
        if (current)
          setProfileError(
            error instanceof Error ? error.message : 'Profile unavailable.',
          );
      });
    void refreshProfile();
    const onVisible=()=>{if(document.visibilityState==='visible')void refreshProfile();};
    window.addEventListener('focus',refreshProfile);
    document.addEventListener('visibilitychange',onVisible);
    return () => {
      current = false;
      window.removeEventListener('focus',refreshProfile);
      document.removeEventListener('visibilitychange',onVisible);
    };
  }, [user.id, profileAttempt]);
  useEffect(() => {
    if (sheet && !dialog.current?.open) dialog.current?.showModal();
    if (!sheet) dialog.current?.close();
  }, [sheet]);
  function close() {
    setSheet(null);
  }
  function open(next: Sheet) {
    setNotice('');
    setSheetError('');
    setSheet(next);
  }
  const active =
    user.subscriptionStatus === 'active' ||
    user.subscriptionStatus === 'lifetime';
  const canCancel =
    !!user.stripeSubscriptionId ||
    (!user.legacyDiscordId &&
      config?.directMode &&
      user.subscriptionStatus === 'active');
  const [confirmingPayment, setConfirmingPayment] = useState(() =>
    new URLSearchParams(location.search).has('session_id'),
  );
  useEffect(() => {
    if (!confirmingPayment) return;
    if (active && user.stripeSubscriptionId) {
      setConfirmingPayment(false);
      history.replaceState(null, '', location.pathname);
      setNotice('Subscription activated.');
      return;
    }
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function checkPayment() {
      try {
        const res = await fetch('/api/user/' + encodeURIComponent(user.id));
        if (res.ok) {
          const { user: refreshed } = await res.json();
          if (
            !stopped &&
            refreshed.stripeSubscriptionId &&
            refreshed.subscriptionStatus === 'active'
          ) {
            onLoginSuccess(refreshed);
            return;
          }
        }
      } catch {
        /* Retry while the payment confirmation is pending. */
      }
      if (stopped) return;
      if (++attempts < 12) timer = setTimeout(checkPayment, 2500);
      else {
        setConfirmingPayment(false);
        setNotice(
          'Payment confirmation is pending. Refresh your account shortly.',
        );
      }
    }
    checkPayment();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [
    active,
    confirmingPayment,
    user.stripeSubscriptionId,
    user.id,
    onLoginSuccess,
  ]);

  async function action(endpoint: string, extra = {}) {
    setBusy(true);
    setNotice('');
    try {
      const res = await fetch('/api/user/' + endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, ...extra }),
      });
      const data = await res.json();
      if (!res.ok || data.success === false)
        throw new Error(data.error || 'Please try again.');
      if (
        (endpoint === 'link-discord' ||
          endpoint === 'subscribe' ||
          endpoint === 'change-plan') &&
        !data.direct &&
        data.url
      ) {
        window.location.assign(data.url);
        return;
      }
      if (data.user) onLoginSuccess(data.user);
      close();
      const messages: Record<string, string> = {
        subscribe: 'Subscription activated.',
        'cancel-subscription': 'Subscription canceled.',
        'change-plan': 'Billing cycle updated.',
        'link-discord': 'Discord linked.',
        'unlink-discord': 'Discord unlinked.',
      };
      setNotice(messages[endpoint]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Please try again.';
      if (sheet) setSheetError(message);
      else setNotice(message);
    } finally {
      setBusy(false);
    }
  }
  const trialActive = Boolean(
    user.trialClaimedAt &&
      user.trialEndsAt &&
      Date.parse(user.trialEndsAt) > Date.now(),
  );
  const trialEligible =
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
    !user.inLdapGroup;
  const plan =
    user.subscriptionStatus === 'lifetime'
      ? 'Lifetime'
      : plans.find((p) => p.id === user.subscriptionPlan)?.label;
  const status =
    user.subscriptionStatus === 'past_due'
      ? 'Payment overdue'
      : active
        ? 'Active'
        : 'Inactive';
  const through =
    user.subscriptionStatus !== 'lifetime' && dateLabel(user.currentPeriodEnd);
  const lastPaid = dateLabel(user.lastPaymentAt);
  let amount = '';
  if (
    typeof user.lastPaymentAmountMinor === 'number' &&
    /^[a-z]{3}$/i.test(user.lastPaymentCurrency || '')
  ) {
    try {
      amount = new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: user.lastPaymentCurrency,
      }).format(user.lastPaymentAmountMinor / 100);
    } catch {
      /* Legacy payments may lack a recognized currency. */
    }
  }
  const joined = dateLabel(user.createdAt, true);
  const title = {
    details: 'Edit profile',
    password: 'Change password',
    discord: 'Discord connection',
    cancel: 'Cancel subscription?',
    billing: 'Manage subscription',
  };
  return (
    <div className="shell member-portal">
      <section className="portal-cover" aria-labelledby="portal-title">
        <h1 id="portal-title">My account</h1>
        <div className="portal-cover-bottom">
          <div className="portal-identity">
            <Avatar
              name={user.displayName || user.username}
              photo={profile?.avatar}
            />
            <div>
              <h2>{user.displayName || user.username}</h2>
              <div className="portal-handle">
                <span>@{user.username}</span>
                {joined && (
                  <span>
                    <CalendarDays size={13} /> Joined {joined}
                  </span>
                )}
              </div>
            </div>
          </div>
          {active && config?.serviceUrl && !config.memberApps && (
            <a
              href={config.serviceUrl}
              target="_blank"
              rel="noreferrer"
              className="portal-launch"
            >
              <Play size={15} fill="currentColor" />
              Open membership
              <ArrowUpRight size={16} />
            </a>
          )}
        </div>
      </section>
      {(notice || confirmingPayment) && (
        <p className="portal-feedback" role="status">
          {confirmingPayment ? 'Confirming your payment…' : notice}
        </p>
      )}
      <div className="portal-columns">
        <section className="portal-panel portal-billing">
          <div className="portal-panel-heading">
            <h2>Membership</h2>
            <span className={'portal-status ' + user.subscriptionStatus}>
              <i aria-hidden="true" />
              {status}
            </span>
          </div>
          {user.pendingDiscount && (
            <p className="portal-feedback">
              {user.pendingDiscount.percent}% discount available at checkout.
            </p>
          )}
          {user.upgradeOrder && !user.stripeSubscriptionId ? (
            <div className="portal-billing-actions">
              <a
                className="portal-secondary"
                href="https://upgrade.chat/profile"
                target="_blank"
                rel="noreferrer"
              >
                Manage subscription at Upgrade.Chat ↗
              </a>
            </div>
          ) : user.migrationEnd ||
            (user.creditUntil && !user.stripeSubscriptionId) ? (
            <div className="portal-plans">
              <h3>
                {user.migrationEnd
                  ? 'Continue with monthly membership'
                  : 'Membership credit'}
              </h3>
              {user.migrationPrice && (
                <p>
                  {new Intl.NumberFormat(undefined, {
                    style: 'currency',
                    currency: user.migrationPrice.currency,
                  }).format(user.migrationPrice.minor / 100)}{' '}
                  / month
                </p>
              )}
              <p>
                Access through{' '}
                {dateLabel(user.migrationEnd || user.creditUntil)}. Confirm your
                billing dates and price at checkout.
              </p>
              <button
                className="primary"
                disabled={busy}
                onClick={() => action('subscribe', { plan: 'monthly' })}
              >
                Review monthly checkout
              </button>
            </div>
          ) : trialActive ? (
            <div className="portal-plans">
              <h3>Free trial active</h3>
              <p>
                Your free trial runs through{' '}
                {new Date(user.trialEndsAt!).toLocaleString()}.
                {user.stripeSubscriptionId
                  ? config?.freeTrialCardRequiredUpfront === false
                    ? ' Add a card before the trial ends to keep access; without one it cancels and nothing is charged.'
                    : ' Your card will be charged when the trial ends unless you cancel before then.'
                  : ' Subscribe after it ends to keep access.'}
              </p>
              {user.stripeSubscriptionId && (
                <button
                  type="button"
                  className="portal-secondary"
                  disabled={busy}
                  onClick={() => open('cancel')}
                >
                  Cancel before first charge
                </button>
              )}
            </div>
          ) : active || canCancel ? (
            <>
              <div className="portal-plan">
                <span className="portal-plan-icon">
                  <CreditCard size={25} strokeWidth={1.5} />
                </span>
                <div>
                  <span className="portal-caption">Current plan</span>
                  <h3>{plan || 'Membership'}</h3>
                </div>
              </div>
              {(through || lastPaid || amount || user.subscribedAt) && (
                <dl className="portal-billing-facts">
                  {through ? (
                    <div>
                      <dt>Current period ends</dt>
                      <dd>{through}</dd>
                    </div>
                  ) : (
                    dateLabel(user.subscribedAt) && (
                      <div>
                        <dt>Subscribed</dt>
                        <dd>{dateLabel(user.subscribedAt)}</dd>
                      </div>
                    )
                  )}
                  {(lastPaid || amount) && (
                    <div>
                      <dt>Last payment</dt>
                      <dd>{amount || lastPaid}</dd>
                      {amount && lastPaid && (
                        <dd className="portal-date">{lastPaid}</dd>
                      )}
                    </div>
                  )}
                </dl>
              )}
              <div className="portal-billing-actions">
                <button
                  className="portal-secondary"
                  disabled={busy}
                  onClick={() => open('billing')}
                >
                  {canCancel ? 'Change plan' : 'Manage subscription'}
                </button>
                {canCancel && (
                  <button
                    className="portal-secondary"
                    disabled={busy}
                    onClick={() => open('cancel')}
                  >
                    Cancel subscription
                  </button>
                )}
              </div>
            </>
          ) : (
            <form
              className="portal-plans"
              onSubmit={(e) => {
                e.preventDefault();
                action('subscribe', { plan: selected });
              }}
            >
              <h3>Choose your billing cycle</h3>
              <PlanPicker
                config={config}
                selected={selected}
                onSelect={onSelect}
                showTrialNote={
                  trialEligible && config?.freeTrialEnabled !== false
                }
              />
              <ContinueButton
                disabled={
                  busy || confirmingPayment || !hasPlanPrice(config, selected)
                }
              >
                {busy ? 'Please wait…' : 'Subscribe'}
              </ContinueButton>
              <button
                type="button"
                className="portal-link portal-existing-billing"
                disabled={busy}
                onClick={() => open('billing')}
              >
                Manage subscription
              </button>
            </form>
          )}
        </section>
        <section className="portal-panel">
          <div className="portal-panel-heading">
            <h2>Account settings</h2>
          </div>
          <div className="portal-rows">
            <SettingRow
              icon={<UserRound />}
              title="Edit profile"
              detail={user.email}
              onClick={() => open('details')}
            />
            <SettingRow
              icon={<KeyRound />}
              title="Change password"
              onClick={() => open('password')}
            />
            {(config?.discordOffered || config?.discordEnabled || user.discordId) && (
              <SettingRow
                icon={<MessageCircle />}
                title={user.discordVerified ? 'Discord connection' : 'Link Discord'}
                detail={
                  user.discordVerified
                    ? user.discordUsername || user.discordId
                    : 'Optional · Get your Discord rank'
                }
                onClick={() => open('discord')}
              />
            )}
          </div>
        </section>
      </div>
      <MemberApps config={config?.memberApps} username={user.username} active={active} />
      <dialog
        ref={dialog}
        className="portal-dialog"
        aria-labelledby="portal-dialog-title"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) close();
        }}
        onClick={(e) => {
          if (e.target === dialog.current && !busy) {
            const bounds = dialog.current.getBoundingClientRect();
            if (
              e.clientX < bounds.left ||
              e.clientX > bounds.right ||
              e.clientY < bounds.top ||
              e.clientY > bounds.bottom
            )
              close();
          }
        }}
      >
        {sheet && (
          <>
            <div className="portal-dialog-head">
              <h2 id="portal-dialog-title">{title[sheet]}</h2>
              <button
                className="portal-close"
                type="button"
                aria-label="Close"
                disabled={busy}
                onClick={close}
              >
                <X size={19} />
              </button>
            </div>
            {sheetError && (
              <p role="alert" className="portal-feedback">
                {sheetError}
              </p>
            )}
            {sheet === 'details' && !profile ? (
              <div className="portal-loading" role="status">
                {profileError ? (
                  <>
                    {profileError}{' '}
                    <button
                      className="portal-link"
                      onClick={() => setProfileAttempt((n) => n + 1)}
                    >
                      Try again
                    </button>
                  </>
                ) : (
                  <>
                    <LoaderCircle size={16} className="portal-spin" /> Loading
                    profile…
                  </>
                )}
              </div>
            ) : (
              (sheet === 'details' || sheet === 'password') && (
                <MemberProfile
                  key={sheet}
                  mode={sheet}
                  user={user}
                  profile={profile}
                  busy={busy}
                  onBusy={setBusy}
                  onCancel={close}
                  onSaved={(message, updated, details) => {
                    if (updated) onLoginSuccess(updated);
                    if (details) setProfile(details);
                    close();
                    setNotice(message);
                  }}
                />
              )
            )}
            {sheet === 'billing' &&
              (!billing ? (
                sheetError ? (
                  <button
                    className="portal-secondary"
                    onClick={() => setBillingAttempt((n) => n + 1)}
                  >
                    Retry
                  </button>
                ) : (
                  <p role="status" className="portal-loading">
                    <LoaderCircle className="portal-spin" size={16} /> Checking
                    billing…
                  </p>
                )
              ) : billing.kind === 'none' ? (
                <p className="portal-connection">
                  {user.subscriptionStatus === 'lifetime'
                    ? 'You have lifetime access. There are no recurring payments to change or cancel.'
                    : 'No recurring subscription is linked to this account.'}
                </p>
              ) : !billing.canChange ? (
                <>
                  <p>
                    This subscription is currently ineligible for a billing
                    cycle change. You can still cancel it.
                  </p>
                  <div className="portal-dialog-actions">
                    <button
                      className="portal-secondary"
                      onClick={() => open('cancel')}
                    >
                      Cancel subscription
                    </button>
                  </div>
                </>
              ) : (
                <form
                  className="portal-change-plan"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (config)
                      action('change-plan', {
                        plan: newPlan,
                        amount: Math.round(planPrice(config, newPlan) * 100),
                        currency: config.currency.toLowerCase(),
                      });
                  }}
                >
                  <p>
                    Current billing cycle{' '}
                    <strong>
                      {plans.find((p) => p.id === billing.plan)?.label ||
                        'Recurring membership'}
                    </strong>
                  </p>
                  <PlanPicker
                    config={config}
                    selected={newPlan}
                    onSelect={setNewPlan}
                  />
                  <p>
                    {billing.kind === 'stripe'
                      ? 'Review the new rate and any charge or credit in Stripe before confirming.'
                      : 'Direct Pay applies the change immediately. Your current end date stays the same.'}
                  </p>
                  <div className="portal-dialog-actions">
                    <button
                      type="button"
                      className="portal-secondary"
                      disabled={busy}
                      onClick={() => open('cancel')}
                    >
                      Cancel subscription
                    </button>
                    <button
                      className="primary"
                      disabled={
                        busy ||
                        newPlan === billing.plan ||
                        !hasPlanPrice(config, newPlan)
                      }
                    >
                      {busy
                        ? 'Please wait…'
                        : billing.kind === 'stripe'
                          ? 'Review change in Stripe'
                          : 'Save billing cycle'}
                    </button>
                  </div>
                </form>
              ))}
            {sheet === 'cancel' && (
              <>
                <p className="portal-warning">
                  <CircleAlert size={18} />
                  {user.subscriptionStatus === 'lifetime'
                    ? 'Recurring billing stops immediately. You keep your lifetime access.'
                    : 'Billing stops and membership access ends immediately.'}
                </p>
                <div className="portal-dialog-actions">
                  <button
                    type="button"
                    className="portal-secondary"
                    disabled={busy}
                    onClick={close}
                  >
                    Keep subscription
                  </button>
                  <button
                    className="portal-danger"
                    disabled={busy}
                    onClick={() => action('cancel-subscription')}
                  >
                    {busy ? 'Canceling…' : 'Confirm cancellation'}
                  </button>
                </div>
              </>
            )}
            {sheet === 'discord' &&
              (user.discordVerified ? (
                <>
                  <p className="portal-connection">
                    <MessageCircle size={18} />
                    {user.discordUsername || user.discordId}
                  </p>
                  <div className="portal-dialog-actions">
                    <button
                      className="portal-secondary"
                      disabled={busy}
                      onClick={close}
                    >
                      Close
                    </button>
                    <button
                      disabled={busy}
                      className="portal-danger"
                      onClick={() => action('unlink-discord')}
                    >
                      {busy ? 'Unlinking…' : 'Unlink account'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p>Link your Discord account to receive your membership rank in the server. Linking is optional.</p>
                  {config?.discordEnabled ? (
                    <button className="primary" disabled={busy} onClick={() => action('link-discord')}>
                      Continue with Discord
                    </button>
                  ) : (
                    <p className="portal-connection">Discord linking is currently unavailable.</p>
                  )}
                </>
              ))}
          </>
        )}
      </dialog>
    </div>
  );
}
