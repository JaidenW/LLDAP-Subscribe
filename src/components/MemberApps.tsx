import { useRef, useState } from 'react';
import { ArrowUpRight, Check, Copy, MessageCircle, Smartphone } from 'lucide-react';
import { AppBrandIcon } from './AppBrandIcon';
import { appDefinitions, libraryStatsMemberLabel, normalizeLibraryScanPriority, type MemberAppsConfig } from '../memberApps';

function CopyField({ name, label, value }: { name: string; label: string; value: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw Error('Clipboard unavailable.');
      await navigator.clipboard.writeText(value);
      setStatus('copied');
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus('manual');
    }
  }
  return (
    <div className="portal-app-field">
      <span>{label}</span>
      <input ref={field} readOnly value={value} aria-label={name + ' ' + label.toLowerCase()} onFocus={event => event.currentTarget.select()} />
      <button type="button" onClick={copy} aria-label={'Copy ' + name + ' ' + label.toLowerCase()} title={status === 'copied' ? 'Copied' : 'Copy ' + label.toLowerCase()}>{status === 'copied' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}</button>
      <span className="portal-app-copy-status" role="status">{status === 'copied' ? label + ' copied.' : status === 'manual' ? label + ' selected. Copy the selected text.' : ''}</span>
    </div>
  );
}

export function MemberApps({ config, username, active }: {
  config?: MemberAppsConfig | null;
  username: string;
  active: boolean;
}) {
  const order = normalizeLibraryScanPriority(config?.order);
  const enabled = [...appDefinitions]
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
    .filter(({ id }) => config?.[id].enabled);
  if (!config || !enabled.length) return null;
  const loginApps = enabled.filter(({ id }) => id !== 'plex').map(({ name }) => name).join(' & ');
  return (
    <section className="portal-panel portal-apps" aria-labelledby="member-apps-title">
      <div className="portal-panel-heading"><h2 id="member-apps-title">Your apps</h2></div>
      {!active && <p className="portal-apps-notice">Activate your membership to start watching.</p>}
      <div className="portal-app-grid">
        {enabled.map(({ id, name, androidUrl, iosUrl }) => {
          const plex = id === 'plex';
          const url = config[id].url || (plex ? 'https://app.plex.tv/desktop/' : '');
          return (
            <article className={'portal-app-card portal-app-' + id} key={id}>
              <div className="portal-app-header">
                <div className="portal-app-name"><span className="portal-app-icon"><AppBrandIcon id={id} size={19} /></span><h3>{name}</h3></div>
                {active && url && <a className="portal-app-open" aria-label={'Launch ' + name} title={'Launch ' + name} href={url} target="_blank" rel="noreferrer"><ArrowUpRight size={16} aria-hidden="true" /></a>}
              </div>
              {libraryStatsMemberLabel(config[id].stats) && <p className="portal-app-library">{libraryStatsMemberLabel(config[id].stats)}</p>}
              <div className="portal-app-downloads" aria-label={name + ' mobile apps'}>
                <Smartphone size={13} aria-hidden="true" />
                <a href={androidUrl} target="_blank" rel="noreferrer" aria-label={'Download ' + name + ' for Android'}>Android <ArrowUpRight size={12} aria-hidden="true" /></a>
                <a href={iosUrl} target="_blank" rel="noreferrer" aria-label={'Download ' + name + ' for iOS'}>iOS <ArrowUpRight size={12} aria-hidden="true" /></a>
              </div>
              {active && <div className="portal-app-setup" aria-label={name + ' app setup'}>
                {plex ? <>
                  <p>Use your Plex account. Request an invitation in Discord.</p>
                  <a className="portal-app-discord" href={config.discordInviteUrl} target="_blank" rel="noreferrer"><MessageCircle size={13} aria-hidden="true" />Discord<ArrowUpRight size={13} aria-hidden="true" /></a>
                </> : <>
                  <CopyField name={name} label="Server" value={config[id].url} />
                  <CopyField name={name} label="Username" value={username} />
                </>}
              </div>}
            </article>
          );
        })}
      </div>
      {loginApps && <div className="portal-apps-login">
        <span>Use your membership password for {loginApps}.</span>
        {!config.plex.enabled && config.discordInviteUrl && <a href={config.discordInviteUrl} target="_blank" rel="noreferrer">Help on Discord<ArrowUpRight size={13} aria-hidden="true" /></a>}
      </div>}
    </section>
  );
}
