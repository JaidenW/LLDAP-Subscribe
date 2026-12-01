import { useEffect, useState, type FormEvent } from 'react';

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

export function AdminAccess({ onSuccess }: { onSuccess: () => void }) {
  const [mode, setMode] = useState<Mode>('loading');
  const [config, setConfig] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [checks, setChecks] = useState<Check[]>([]);
  const [pending, setPending] = useState('');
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
        if (!result.checks)
          setError(result.error || 'Request failed. Try again.');
        return;
      }
      if (action === 'unlock') {
        setConfig(result.lldap);
        setMode('confirm');
      } else if (action !== 'test') onSuccess();
    } catch {
      setError('Could not reach LLDAP-Subscribe. Try again.');
    } finally {
      setPending('');
    }
  }

  return (
    <section className="portal-panel max-w-lg mx-auto my-12 p-6">
      <h2 className="text-xl font-bold mb-4">
        {connecting
          ? 'Connect your directory'
          : mode === 'unlock'
            ? 'Unlock setup'
            : 'Administration'}
      </h2>
      <form
        className="portal-form"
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
              required
              disabled={!!pending}
            />
          </label>
        )}
        {mode !== 'loading' && (
          <>
            <label>
              {mode === 'unlock'
                ? 'Setup or recovery password'
                : 'Directory administrator password'}
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                disabled={!!pending}
              />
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
            <button type="submit" className="primary" disabled={!!pending}>
              {pending && pending !== 'test'
                ? 'Checking…'
                : mode === 'unlock'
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
            onClick={() => {
              setError('');
              setMode('unlock');
            }}
          >
            Use a host recovery password
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}
