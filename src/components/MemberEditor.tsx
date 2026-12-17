import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { UserAccount } from '../types';

export function MemberEditor({
  member,
  onClose,
  onSaved,
}: {
  member: UserAccount;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit(
    event: FormEvent<HTMLFormElement>,
    action: 'profile' | 'password' | 'reset',
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (name: string) => String(fields.get(name) || '').trim();
    let url = '/api/admin/users/update';
    let body: object;
    if (action === 'profile') {
      // Send only changed fields so a concurrent billing event keeps its new period or plan.
      const updates: Record<string, string | boolean | null> = {};
      for (const key of [
        'displayName',
        'email',
        'subscriptionStatus',
        'subscriptionPlan',
      ] as const) {
        if (
          value(key) !==
          (member[key] || (key === 'subscriptionPlan' ? 'none' : ''))
        )
          updates[key] = value(key);
      }
      for (const key of ['inLdapGroup', 'hasDiscordRole'] as const) {
        if (fields.has(key) !== !!member[key]) updates[key] = fields.has(key);
      }
      const date = value('currentPeriodEnd');
      if (date !== (member.currentPeriodEnd?.slice(0, 10) || ''))
        updates.currentPeriodEnd = date ? new Date(date).toISOString() : null;
      body = { userId: member.id, updates };
    } else if (action === 'password') {
      url = '/api/admin/users/' + encodeURIComponent(member.id) + '/password';
      body = { password: fields.get('password') };
    } else {
      url = '/api/user/request-reset-password';
      body = { usernameOrEmail: member.username };
    }
    setMessage('');
    setBusy(true);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok || result.success === false)
        throw new Error(result.error || 'The change could not be saved.');
      if (action === 'profile') {
        await onSaved();
        onClose();
      } else {
        form.reset();
        setMessage(
          action === 'password'
            ? 'Password updated. Existing LLDAP-Subscribe sessions have ended.'
            : 'Password reset email requested.',
        );
        await onSaved();
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'The request failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="auth-dialog member-editor"
      ref={dialog}
      aria-labelledby="profile-title"
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else onClose();
      }}
    >
      <div className="editor-head">
        <div>
          <h2 id="profile-title">Edit profile</h2>
          <p>@{member.username}</p>
        </div>
        <button disabled={busy} aria-label="Close profile" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <form onSubmit={(e) => submit(e, 'profile')} className="editor-form">
        <div className="editor-fields">
          <label>
            Display name
            <input
              name="displayName"
              defaultValue={member.displayName}
              required
            />
          </label>
          <label>
            Email
            <input
              name="email"
              type="email"
              defaultValue={member.email}
              required
            />
          </label>
          <label>
            Membership status
            <select
              name="subscriptionStatus"
              defaultValue={member.subscriptionStatus}
            >
              <option value="inactive">Inactive</option>
              <option value="active">Active</option>
              <option value="past_due">Past due</option>
              <option value="lifetime">Lifetime</option>
            </select>
          </label>
          <label>
            Plan
            <select
              name="subscriptionPlan"
              defaultValue={member.subscriptionPlan || 'none'}
            >
              <option value="none">None</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="annual">Annual</option>
              <option value="lifetime">Lifetime</option>
            </select>
          </label>
          <label>
            Access period ends
            <input
              type="date"
              name="currentPeriodEnd"
              defaultValue={member.currentPeriodEnd?.slice(0, 10)}
            />
          </label>
          <label>
            Discord user ID
            <input
              readOnly name="discordId"
              inputMode="numeric"
              defaultValue={member.discordId}
            />
          </label>
        </div>
        {member.stripeSubscriptionId && (
          <p className="field-note">
            Plan and period edits apply to site access. Stripe manages the
            billing schedule separately.
          </p>
        )}
        <div className="editor-checks">
          {(
            [
              ['inLdapGroup', 'Directory subscriber group'],
              ['hasDiscordRole', 'Discord subscriber role'],
              ['isAdmin', 'Site administrator flag'],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                name={key}
                defaultChecked={!!member[key]}
              />
              {label}
            </label>
          ))}
        </div>
        <button className="primary" disabled={busy}>
          Save profile
        </button>
      </form>
      <section className="editor-security">
        <h3>Password</h3>
        <form onSubmit={(e) => submit(e, 'password')}>
          <label>
            New password
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={256}
              required
            />
          </label>
          <button className="manage-profile" disabled={busy}>
            Set password
          </button>
        </form>
        <form onSubmit={(e) => submit(e, 'reset')}>
          <button className="text-link" disabled={busy}>
            Send reset email
          </button>
        </form>
      </section>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
    </dialog>
  );
}
