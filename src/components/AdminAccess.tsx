import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Eye, EyeOff, LoaderCircle, ShieldCheck } from 'lucide-react';
import type { Branding } from '../branding';
import { BrandMark } from './BrandMark';

type Mode = 'loading' | 'login' | 'unlock' | 'confirm';
type Check = {
  label: string;
  status: 'passed' | 'failed' | 'skipped';
  message: string;
};

const directoryFields = [
  ['serverUrl', 'LLDAP web/API URL', 'http://lldap:17170'],
  ['nativeUrl', 'LDAP password setup URL', 'ldap://lldap:3890'],
  ['baseDn', 'Base DN', 'dc=example,dc=com'],
  ['adminGroupId', 'Administrator group', 'lldap_admin'],
] as const;

export function AdminAccess({ onSuccess, branding }: { onSuccess: () => void; branding?: Branding }) {
  const [mode, setMode] = useState<Mode>('loading');
  const [config, setConfig] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [checks, setChecks] = useState<Check[]>([]);
  const [pending, setPending] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [shake, setShake] = useState(0);
  const connecting = mode === 'confirm';

  useEffect(() => {
    fetch('/api/admin/access')
      .then((r) => r.json())
      .then((v) => setMode(v.setup ? 'unlock' : 'login'))
      .catch(() => setError('Could not load administration. Reload to retry.'));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const button = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    const action = connecting && button?.value === 'test' ? 'test' : mode;
    const payload = {
      password: form.get('password'),
      username: form.get('username'),
      ...(connecting
        ? {
            lldap: Object.fromEntries(
              directoryFields.map(([key]) => [key, form.get(key)]),
            ),
          }
        : {}),
    };
    setPending(action);
    setError('');
    setChecks([]);
    try {
      const response = await fetch(
        '/api/admin/' + (action === 'login' ? 'login' : 'setup/' + action),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      const result = await response.json();
      if (result.checks) setChecks(result.checks);
      if (!response.ok) {
        if (connecting && response.status === 401) setMode('unlock');
        if (!result.checks) {
          setError(result.error || 'Request failed. Try again.');
          setShake((n) => n + 1);
        }
        return;
      }
      if (action === 'unlock') {
        setConfig(result.lldap);
        setMode('confirm');
      } else if (action !== 'test') onSuccess();
    } catch {
      setError('Could not reach LLDAP-Subscribe. Try again.');
      setShake((n) => n + 1);
    } finally {
      setPending('');
    }
  }

  const caps = (event: KeyboardEvent<HTMLInputElement>) =>
    setCapsLock(event.getModifierState?.('CapsLock') ?? false);
  return (
    <section
      className={'auth-card auth-card-admin' + (shake && error ? ' auth-shake' : '')}
    >
      <div className="auth-brand">
        <BrandMark branding={branding} />
      </div>
      <span className="auth-badge">
        <ShieldCheck size={13} aria-hidden="true" /> Administration
      </span>
      {(connecting || mode === 'unlock') && (
        <>
          <h2 className="auth-title">
            {connecting ? 'Connect your directory' : 'Unlock setup'}
          </h2>
          <p className="auth-subtitle">
            {connecting
              ? 'Confirm the directory administrator for this site.'
              : 'Enter the setup or host recovery password to continue.'}
          </p>
        </>
      )}
      <form
        className="portal-form auth-form"
        key={mode}
        onSubmit={submit}
        onChange={() => {
          setChecks([]);
          setError('');
        }}
      >
        {connecting &&
          directoryFields.map(([key, label, placeholder]) => (
            <label key={key}>
              {label}
              <input
                name={key}
                defaultValue={config[key] || ''}
                placeholder={placeholder}
                required={key !== 'nativeUrl'}
                disabled={!!pending}
              />
            </label>
          ))}
        {(connecting || mode === 'login') && (
          <label>
            Directory administrator username
            <input
              name="username"
              autoComplete="username"
              defaultValue={connecting ? config.adminUser : ''}
              autoFocus
              required
              disabled={!!pending}
            />
          </label>
        )}
        {mode === 'loading' && !error && (
          <p className="auth-loading" role="status">
            <LoaderCircle className="auth-spinner" size={18} aria-hidden="true" />
            Loading administration…
          </p>
        )}
        {mode !== 'loading' && (
          <>
            <label>
              {mode === 'unlock'
                ? 'Setup or recovery password'
                : 'Directory administrator password'}
              <span className="auth-password">
                <input
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  autoFocus={mode === 'unlock'}
                  required
                  disabled={!!pending}
                  onKeyDown={caps}
                  onKeyUp={caps}
                  onBlur={() => setCapsLock(false)}
                />
                <button
                  type="button"
                  className="auth-eye"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  disabled={!!pending}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
              {capsLock && <span className="auth-caps">Caps Lock is on</span>}
            </label>
            {connecting && (
              <>
                <p className="text-sm text-neutral-400">
                  LLDAP-Subscribe saves this account to manage directory members. You
                  can also use it to sign in to administration.
                </p>
                <button
                  type="submit"
                  value="test"
                  className="portal-secondary"
                  disabled={!!pending}
                >
                  {pending === 'test'
                    ? 'Testing connection…'
                    : 'Test connection'}
                </button>
                <div aria-live="polite">
                  {checks.length > 0 && (
                    <ul className="space-y-2">
                      {checks.map((c) => (
                        <li
                          key={c.label}
                          className="rounded-lg border border-neutral-800 px-3 py-2 text-sm"
                        >
                          <strong>{c.label}</strong>
                          <span
                            className={
                              c.status === 'passed'
                                ? 'text-emerald-300'
                                : c.status === 'failed'
                                  ? 'text-red-300'
                                  : 'text-neutral-400'
                            }
                          >
                            {' '}
                            ·{' '}
                            {c.status === 'passed'
                              ? 'Passed'
                              : c.status === 'failed'
                                ? 'Failed'
                                : 'Skipped'}
                          </span>
                          <p>{c.message}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
            <button type="submit" className="primary auth-submit" disabled={!!pending}>
              {pending && pending !== 'test' ? (
                <>
                  <LoaderCircle className="auth-spinner" size={16} aria-hidden="true" />
                  Checking…
                </>
              ) : mode === 'unlock'
                  ? 'Unlock setup'
                  : connecting
                    ? 'Confirm administrator'
                    : 'Sign in'}
            </button>
          </>
        )}
        {mode === 'login' && (
          <button
            type="button"
            className="text-link switch-mode"
            onClick={() => {
              setError('');
              setMode('unlock');
            }}
          >
            Use a host recovery password
          </button>
        )}
        {error && <p className="auth-error" role="alert">{error}</p>}
      </form>
    </section>
  );
}
