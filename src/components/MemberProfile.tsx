import { useState, type FormEvent } from 'react';
import { Camera, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import type { UserAccount } from '../types';

export type Profile = {
  displayName: string;
  email: string;
  firstName: string;
  lastName: string;
  avatar?: string;
};

export function Avatar({ name, photo }: { name: string; photo?: string }) {
  const initials = (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => Array.from(word)[0])
      .join('') || 'S'
  ).toUpperCase();
  return (
    <span className="portal-avatar" aria-hidden="true">
      {photo ? (
        <img alt="" src={'data:image/jpeg;base64,' + photo} />
      ) : (
        initials
      )}
    </span>
  );
}

export async function profileRequest(
  userId: string,
  action: string,
  fields = {},
) {
  const res = await fetch('/api/user/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, action, ...fields }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Please try again.');
  return data;
}

export function MemberProfile({
  user,
  profile,
  mode,
  busy,
  onBusy,
  onSaved,
  onCancel,
}: {
  user: UserAccount;
  profile: Profile | null;
  mode: 'details' | 'password';
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onSaved: (message: string, user?: UserAccount, profile?: Profile) => void;
}) {
  const [notice, setNotice] = useState('');
  const [show, setShow] = useState(false);
  const [photo, setPhoto] = useState<string | undefined>(undefined);
  const [reading, setReading] = useState(false);
  const details = mode === 'details';

  async function emailReset() {
    onBusy(true);
    setNotice('');
    try {
      const res = await fetch('/api/user/request-reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernameOrEmail: user.username }),
      });
      const data = await res.json();
      if (!res.ok || !data.success)
        throw new Error('Password reset is temporarily unavailable.');
      setNotice('Check your email for your password reset link.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      onBusy(false);
    }
  }

  async function choosePhoto(file?: File) {
    if (!file) return;
    setNotice('');
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 5 * 1024 * 1024
    ) {
      setNotice('Choose a PNG, JPEG or WebP image up to 5 MB.');
      return;
    }
    setReading(true);
    try {
      const url = URL.createObjectURL(file);
      let result: string;
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const scale = Math.min(1, 512 / image.width, 512 / image.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw Error('Image conversion unavailable.');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        result = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
      } finally {
        URL.revokeObjectURL(url);
      }
      setPhoto(result);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : 'Could not read that image.',
      );
    } finally {
      setReading(false);
    }
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    onBusy(true);
    setNotice('');
    try {
      const data = await profileRequest(
        user.id,
        details ? 'update' : 'password',
        {
          ...fields,
          ...(details && photo !== undefined ? { avatar: photo } : {}),
        },
      );
      if (details) onSaved('Profile updated.', data.user, data.profile);
      else
        onSaved(
          'Password changed. Your other LLDAP-Subscribe sessions have been signed out.',
        );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      onBusy(false);
    }
  }

  return (
    <form className="portal-form" onSubmit={save}>
      <fieldset disabled={busy || reading}>
        {details && profile && (
          <>
            <div className="portal-photo-field">
              <Avatar
                name={profile.displayName || user.username}
                photo={photo ?? profile.avatar}
              />
              <div>
                <label className="portal-upload">
                  <Camera size={15} /> Change photo
                  <input
                    aria-label="Change profile photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      void choosePhoto(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                <small>PNG, JPEG or WebP up to 5 MB</small>
              </div>
              {(photo ?? profile.avatar) && (
                <button
                  className="portal-link"
                  type="button"
                  onClick={() => setPhoto('')}
                >
                  Remove
                </button>
              )}
            </div>
            <label>
              Display name
              <input
                name="displayName"
                required
                maxLength={128}
                defaultValue={profile.displayName || user.username}
              />
            </label>
            <div className="portal-name-fields">
              <label>
                First name
                <input
                  name="firstName"
                  autoComplete="given-name"
                  maxLength={128}
                  defaultValue={profile.firstName}
                />
              </label>
              <label>
                Last name
                <input
                  name="lastName"
                  autoComplete="family-name"
                  maxLength={128}
                  defaultValue={profile.lastName}
                />
              </label>
            </div>
            <label>
              Sign-in and recovery email
              <input
                type="email"
                name="email"
                autoComplete="email"
                maxLength={254}
                required
                defaultValue={profile.email}
              />
            </label>
          </>
        )}
        <label>
          Current password
          <input
            type="password"
            name="currentPassword"
            autoComplete="current-password"
            required
          />
        </label>
        {!details && (
          <>
            <label htmlFor="portal-new-password">New password</label>
            <div className="portal-password-field">
              <input
                id="portal-new-password"
                type={show ? 'text' : 'password'}
                name="password"
                minLength={8}
                maxLength={256}
                autoComplete="new-password"
                required
              />
              <button
                type="button"
                aria-label={show ? 'Hide new password' : 'Show new password'}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <button type="button" className="portal-link" onClick={emailReset}>
              Forgot your current password?
            </button>
          </>
        )}
      </fieldset>
      {notice && (
        <p role="status" className="portal-feedback">
          {notice}
        </p>
      )}
      <div className="portal-dialog-actions">
        <button
          type="button"
          className="portal-secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button className="primary" disabled={busy || reading}>
          {busy && <LoaderCircle className="portal-spin" size={16} />}
          {details ? 'Save profile' : 'Save password'}
        </button>
      </div>
    </form>
  );
}
