import { useState, type FormEvent } from 'react';
import { ArrowUpRight, CirclePlay, MessageCircle, Play, Save, TvMinimalPlay } from 'lucide-react';
import { appDefinitions, normalizeMemberApps, type MemberAppsConfig } from '../memberApps';

const icons = { emby: CirclePlay, jellyfin: TvMinimalPlay, plex: Play };

export function MemberAppsSettings({ initial, onSaved }: {
  initial?: MemberAppsConfig;
  onSaved: () => Promise<void>;
}) {
  const [value, setValue] = useState(() => normalizeMemberApps(initial));
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [failed, setFailed] = useState(false);
  function change(next: MemberAppsConfig) { setValue(next); setFeedback(''); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFeedback('');
    setFailed(false);
    try {
      const response = await fetch('/api/admin/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberApps: value }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Could not save app settings.');
      setValue(normalizeMemberApps(data.settings.memberApps));
      await onSaved();
      setFeedback('Member apps updated.');
    } catch (error) {
      setFailed(true);
      setFeedback(error instanceof Error ? error.message : 'Could not save app settings.');
    } finally { setBusy(false); }
  }
  return (
    <form className="app-settings" onSubmit={save}>
      <div className="app-settings-heading"><h3>Member apps</h3><p>Choose what appears on member profiles. Disabled apps stay hidden.</p></div>
      <fieldset disabled={busy} className="app-settings-fields">
        <div className="app-settings-grid">
          {appDefinitions.map(({ id, name }) => {
            const Icon = icons[id];
            return (
              <section className={'app-settings-card portal-app-' + id} key={id}>
                <div className="app-settings-card-heading">
                  <span className="portal-app-icon"><Icon size={22} aria-hidden="true" /></span>
                  <h4>{name}</h4>
                  <label className="app-enable"><input type="checkbox" checked={value[id].enabled} onChange={event => change({ ...value, [id]: { ...value[id], enabled: event.target.checked } })} aria-label={'Enable ' + name} /><span>Enable</span></label>
                </div>
                <p>{id === 'plex' ? 'Members request an invitation through Discord.' : 'Use a server that accepts your membership accounts.'}</p>
                <label>{name} {id === 'plex' ? 'web link (optional)' : 'server link'}
                  <input type="url" value={value[id].url} disabled={!value[id].enabled} required={value[id].enabled && id !== 'plex'} maxLength={2048} placeholder={id === 'plex' ? 'https://app.plex.tv/desktop/' : 'https://' + id + '.example.org'} onChange={event => change({ ...value, [id]: { ...value[id], url: event.target.value } })} />
                </label>
                {id !== 'plex' && <label>Mobile server address (optional)
                  <input type="url" value={value[id].setupUrl || ''} disabled={!value[id].enabled} maxLength={2048} placeholder="Same as server link" onChange={event => change({ ...value, [id]: { ...value[id], setupUrl: event.target.value } })} />
                  <small className="app-settings-field-note">Use a different address here if your mobile apps need one.</small>
                </label>}
                {value[id].enabled && value[id].url && /^https?:\/\//i.test(value[id].url) && <a href={value[id].url} target="_blank" rel="noreferrer">Check link <ArrowUpRight size={13} aria-hidden="true" /></a>}
              </section>
            );
          })}
        </div>
        <label className="app-settings-discord"><span><MessageCircle size={16} aria-hidden="true" /> Discord invite or support link</span>
          <input type="url" value={value.discordInviteUrl} required={value.plex.enabled} maxLength={2048} placeholder="https://discord.gg/your-invite" onChange={event => change({ ...value, discordInviteUrl: event.target.value })} />
          <small>Required for Plex invitations. Also shown as a help link for Emby and Jellyfin.</small>
        </label>
      </fieldset>
      <div className="app-settings-save">
        {feedback && <p role={failed ? 'alert' : 'status'}>{feedback}</p>}
        <button className="primary" disabled={busy}><Save size={16} aria-hidden="true" />{busy ? 'Saving…' : 'Save member apps'}</button>
      </div>
    </form>
  );
}
