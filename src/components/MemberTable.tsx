import { Fragment, useState } from 'react';
import { ChevronDown, Pencil } from 'lucide-react';
import type { UserAccount } from '../types';

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
export function memberDate(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not recorded';
  return dateFormat.format(new Date(value));
}

function lastPayment(user: UserAccount) {
  const date = memberDate(user.lastPaymentAt);
  if (user.lastPaymentAmountMinor == null || !user.lastPaymentCurrency)
    return date;
  const formatter = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: user.lastPaymentCurrency,
    currencyDisplay: 'code',
  });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return (
    formatter.format(user.lastPaymentAmountMinor / 10 ** digits) + ' · ' + date
  );
}

export function MemberTable({
  users,
  selected,
  onSelect,
  onSelectAll,
  onEdit,
  onReset,
  onDelete,
  promotions,
}: {
  users: UserAccount[];
  selected: string[];
  onSelect: (id: string) => void;
  onSelectAll: () => void;
  onEdit: (member: UserAccount) => void;
  onReset: (username: string) => void;
  onDelete: (id: string, username: string) => void;
  promotions: Map<string, string>;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const allSelected =
    users.length > 0 && users.every((u) => selected.includes(u.id));
  return (
    <div className="member-list">
      <table className="members-table">
        <caption className="sr-only">
          Member profiles and subscription records
        </caption>
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="Select all matching members"
                checked={allSelected}
                onChange={onSelectAll}
              />
            </th>
            <th>Member</th>
            <th>Membership</th>
            <th>Billing</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {users.length === 0 && (
            <tr>
              <td colSpan={5}>No matching members.</td>
            </tr>
          )}
          {users.map((user) => {
            const open = expanded === user.id;
            const promotion = promotions.get(user.username);
            const status = user.removalPending
              ? 'Deletion pending'
              : {
                  active: 'Active',
                  lifetime: 'Lifetime',
                  past_due: 'Past due',
                  inactive: 'Inactive',
                }[user.subscriptionStatus];
            return (
              <Fragment key={user.id}>
                <tr className={open ? 'member-open' : ''}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={'Select ' + user.username}
                      checked={selected.includes(user.id)}
                      onChange={() => onSelect(user.id)}
                    />
                  </td>
                  <td className="member-identity">
                    <button
                      className="member-name"
                      aria-expanded={open}
                      aria-controls={'details-' + user.id}
                      onClick={() => setExpanded(open ? null : user.id)}
                    >
                      {user.displayName || user.username}
                      <ChevronDown size={14} className={open ? 'turned' : ''} />
                    </button>
                    <span>
                      @{user.username}
                      {user.isAdmin ? ' · Admin' : ''}
                    </span>
                    <span>{user.email}</span>
                  </td>
                  <td>
                    <span
                      className={
                        'member-status ' +
                        (user.removalPending
                          ? 'pending'
                          : user.subscriptionStatus)
                      }
                    >
                      {status}
                    </span>
                    {user.subscriptionPlan &&
                      user.subscriptionPlan !== 'none' &&
                      user.subscriptionPlan !== user.subscriptionStatus && (
                        <span className="member-plan">
                          {user.subscriptionPlan}
                        </span>
                      )}
                    {user.subscribedAt && (
                      <span>Since {memberDate(user.subscribedAt)}</span>
                    )}
                  </td>
                  <td>
                    <strong>Last payment</strong>
                    <span>{lastPayment(user)}</span>
                    {user.currentPeriodEnd && (
                      <>
                        <strong>Period end</strong>
                        <span>{memberDate(user.currentPeriodEnd)}</span>
                      </>
                    )}
                  </td>
                  <td className="member-tools">
                    <button
                      className="manage-profile"
                      disabled={user.removalPending}
                      onClick={() => onEdit(user)}
                    >
                      <Pencil size={13} /> Edit
                    </button>
                  </td>
                </tr>
                {open && (
                  <tr id={'details-' + user.id} className="member-details">
                    <td colSpan={5}>
                      <div className="member-facts">
                        <section>
                          <h4>Site account</h4>
                          <dl>
                            <dt>Account ID</dt>
                            <dd>{user.id}</dd>
                            <dt>Created</dt>
                            <dd>{memberDate(user.createdAt)}</dd>
                            <dt>Last updated</dt>
                            <dd>{memberDate(user.updatedAt)}</dd>
                          </dl>
                        </section>
                        <section>
                          <h4>Subscription</h4>
                          <dl>
                            <dt>Subscribed</dt>
                            <dd>{memberDate(user.subscribedAt)}</dd>
                            {promotion && promotion >= user.createdAt && (
                              <>
                                <dt>Last recorded promotion</dt>
                                <dd>{memberDate(promotion)}</dd>
                              </>
                            )}
                            <dt>Last payment</dt>
                            <dd>{lastPayment(user)}</dd>
                            <dt>Current period ends</dt>
                            <dd>{memberDate(user.currentPeriodEnd)}</dd>
                            {user.upgradeOrder && (
                              <>
                                <dt>Upgrade.Chat order</dt>
                                <dd>{user.upgradeOrder}</dd>
                              </>
                            )}
                            {user.migrationEnd && (
                              <>
                                <dt>Monthly conversion date</dt>
                                <dd>{memberDate(user.migrationEnd)}</dd>
                              </>
                            )}
                            {user.creditUntil && (
                              <>
                                <dt>Credit through</dt>
                                <dd>{memberDate(user.creditUntil)}</dd>
                              </>
                            )}
                            {user.pendingDiscount && (
                              <>
                                <dt>Checkout discount</dt>
                                <dd>{user.pendingDiscount.percent}%</dd>
                              </>
                            )}
                            <dt>Stripe customer</dt>
                            <dd>{user.stripeCustomerId || 'No linked ID'}</dd>
                            <dt>Stripe subscription</dt>
                            <dd>
                              {user.stripeSubscriptionId || 'No linked ID'}
                            </dd>
                            {user.pendingCheckoutId && (
                              <>
                                <dt>Pending checkout</dt>
                                <dd>{user.pendingCheckoutId}</dd>
                              </>
                            )}
                          </dl>
                        </section>
                        <section>
                          <h4>Access & connections</h4>
                          <dl>
                            <dt>Directory groups</dt>
                            <dd>
                              {user.groups?.join(', ') || 'None recorded'}
                            </dd>
                            <dt>Subscriber access</dt>
                            <dd>{user.inLdapGroup ? 'Granted' : 'Inactive'}</dd>
                            {user.discordRolesCheckedAt && (
                              <>
                                <dt>Guild roles</dt>
                                <dd>
                                  {user.discordRoles
                                    ?.map((r) => r.name)
                                    .join(', ') || 'None'}
                                </dd>
                              </>
                            )}
                            {user.legacyDiscordId && (
                              <>
                                <dt>Legacy Discord ID</dt>
                                <dd>{user.legacyDiscordId}</dd>
                              </>
                            )}
                            <dt>
                              {user.discordVerified
                                ? 'Verified Discord'
                                : 'Discord record'}
                            </dt>
                            <dd>
                              {[user.discordUsername, user.discordId]
                                .filter(Boolean)
                                .join(' · ') || 'Unlinked'}
                            </dd>
                            {user.discordId && (
                              <>
                                <dt>Discord role</dt>
                                <dd>
                                  {user.hasDiscordRole
                                    ? 'Assigned'
                                    : 'Unassigned'}
                                </dd>
                              </>
                            )}
                          </dl>
                        </section>
                      </div>
                      <div className="member-links">
                        <button
                          disabled={user.removalPending}
                          onClick={() => onReset(user.username)}
                        >
                          Send password reset
                        </button>
                        <button
                          className="danger-link"
                          onClick={() => onDelete(user.id, user.username)}
                        >
                          {user.removalPending
                            ? 'Retry deletion'
                            : 'Delete account'}
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
