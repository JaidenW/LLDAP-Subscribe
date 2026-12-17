import { colorVariables, shareText } from './branding';
import { Preloader } from './components/Preloader';
import { useState, useEffect, useCallback } from 'react';
import { Navbar } from './components/Navbar';
import { SalesLanding, type Mode } from './components/SalesLanding';
import { UserPortal } from './components/UserPortal';
import { AdminPanel } from './components/AdminPanel';
import type { UserAccount, AdminStats, PublicConfig } from './types';
import type { Plan } from './plans';

export default function App() {
  const [user, setUser] = useState<UserAccount | null>(null);
  const [admin, setAdmin] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [selected, setSelected] = useState<Plan>('monthly');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const fetchConfig = useCallback(async () => {
    const res = await fetch('/api/public-config');
    if (res.ok) setConfig(await res.json());
  }, []);
  const refresh = useCallback(async () => {
    const res = await fetch('/api/admin/stats');
    if (res.ok) setStats(await res.json());
    await fetchConfig();
  }, [fetchConfig]);
  useEffect(() => {
    const id = localStorage.getItem('lldap_user_id');
    const restoring =
      id &&
      !new URLSearchParams(location.search).has('legacy') &&
      !new URLSearchParams(location.hash.slice(1)).has('setup')
        ? fetch('/api/user/' + encodeURIComponent(id))
            .then(async (res) => {
              if (res.ok) setUser((await res.json()).user);
              else localStorage.removeItem('lldap_user_id');
            })
            .catch(() => {})
        : Promise.resolve();
    Promise.all([fetchConfig().catch(() => {}), restoring]).finally(() =>
      setLoading(false),
    );
  }, [fetchConfig]);
  useEffect(() => {
    if (user?.id) fetchConfig().catch(() => {});
  }, [fetchConfig, user?.id]);
  useEffect(() => {
    for (const [name, value] of Object.entries(colorVariables(config?.branding?.colors)))
      document.documentElement.style.setProperty(name, value);
  }, [config?.branding?.colors]);
  useEffect(() => {
    const { title, description: text } = shareText(config?.branding);
    document.title = title;
    const description = document.querySelector('meta[name="description"]');
    description?.setAttribute(
      'content',
      text,
    );
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const icon = config?.branding?.favicon;
    if (icon) {
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.append(link);
      }
      link.href = icon;
    } else link?.remove();
  }, [config?.branding]);
  const signedIn = useCallback((account: UserAccount) => {
    localStorage.setItem('lldap_user_id', account.id);
    setUser(account);
  }, []);
  function navigate(toAdmin: boolean) {
    setAdmin(toAdmin);
    setMode(null);
    window.scrollTo(0, 0);
  }
  return (
    <>
      <Preloader loading={loading} />
      {!loading && (
        <div className={'site' + (!admin && !user ? ' site-landing' : '')}>
          <Navbar
            branding={config?.branding}
            onHome={() => navigate(false)}
            signedIn={!!user}
            onAccount={() => {
              navigate(false);
              if (!user) setMode('login');
            }}
            onLogout={async () => {
              await fetch('/api/user/logout', { method: 'POST' });
              localStorage.removeItem('lldap_user_id');
              setUser(null);
              navigate(false);
            }}
          />
          <main>
            {admin ? (
              <div className="admin shell">
                <AdminPanel stats={stats} onRefreshData={refresh} branding={config?.branding} />
              </div>
            ) : user ? (
              <UserPortal
                currentUser={user}
                config={config}
                selected={selected}
                onSelect={setSelected}
                onLoginSuccess={signedIn}
              />
            ) : (
              <SalesLanding
                config={config}
                selected={selected}
                onSelect={setSelected}
                mode={mode}
                setMode={setMode}
                onLoginSuccess={signedIn}
              />
            )}
          </main>
          <footer>
            <div className="shell bar">
              <span>
                © {new Date().getFullYear()}{' '}
                {config?.branding?.name || 'LLDAP-Subscribe'}
              </span>
              <button onClick={() => navigate(!admin)}>
                {admin ? 'Member area' : 'Administration'}
              </button>
            </div>
          </footer>
        </div>
      )}
    </>
  );
}
