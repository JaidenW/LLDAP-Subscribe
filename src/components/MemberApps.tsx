import { ArrowUpRight, CirclePlay, MessageCircle, Play, TvMinimalPlay, UserRound } from 'lucide-react';
import { appDefinitions, type MemberAppsConfig } from '../memberApps';

const icons = { emby: CirclePlay, jellyfin: TvMinimalPlay, plex: Play };

export function MemberApps({ config, username, active }: {
  config?: MemberAppsConfig | null;
  username: string;
  active: boolean;
}) {
  const enabled = appDefinitions.filter(({ id }) => config?.[id].enabled);
  if (!config || !enabled.length) return null;
  const loginApps = enabled.filter(({ id }) => id !== 'plex').map(({ name }) => name).join(' & ');
  return (
    <section className="portal-panel portal-apps" aria-labelledby="member-apps-title">
      <div className="portal-panel-heading">
        <h2 id="member-apps-title">Your apps</h2>
        <span className="portal-apps-caption">Ready when you are</span>
      </div>
      {!active && <p className="portal-apps-notice">Activate your membership to start watching.</p>}
      <div className="portal-app-grid">
        {enabled.map(({ id, name }) => {
          const Icon = icons[id];
          const plex = id === 'plex';
          return (
            <article className={'portal-app-card portal-app-' + id} key={id}>
              <div className="portal-app-name">
                <span className="portal-app-icon"><Icon size={22} aria-hidden="true" /></span>
                <div><h3>{name}</h3><span>{plex ? 'By invitation' : 'Membership login'}</span></div>
              </div>
              <p>{plex ? 'Ask in Discord for an invitation, then use your Plex account.' : 'Sign in with your membership username and password.'}</p>
              {active && (
                <div className="portal-app-actions">
                  {plex ? (
                    <>
                      <a className="portal-app-open" href={config.discordInviteUrl} target="_blank" rel="noreferrer">
                        <MessageCircle size={15} aria-hidden="true" /> Get invited on Discord <ArrowUpRight size={15} aria-hidden="true" />
                      </a>
                      {config.plex.url && <a className="portal-app-secondary" href={config.plex.url} target="_blank" rel="noreferrer">Open Plex <ArrowUpRight size={13} aria-hidden="true" /></a>}
                    </>
                  ) : (
                    <a className="portal-app-open" aria-label={"Open " + name} href={config[id].url} target="_blank" rel="noreferrer">Open <span className="portal-app-link-name">{name}</span> <ArrowUpRight size={15} aria-hidden="true" /></a>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {loginApps && (
        <div className="portal-apps-login">
          <span><UserRound size={14} aria-hidden="true" /> Your username <strong>{username}</strong></span>
          <span>Use your membership password for {loginApps}.</span>
          {!config.plex.enabled && config.discordInviteUrl && <a href={config.discordInviteUrl} target="_blank" rel="noreferrer">Help on Discord <ArrowUpRight size={13} aria-hidden="true" /></a>}
        </div>
      )}
    </section>
  );
}
