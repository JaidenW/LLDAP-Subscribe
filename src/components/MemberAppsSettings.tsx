import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, PlugZap, RefreshCw, Save } from 'lucide-react';
import { AppBrandIcon } from './AppBrandIcon';
import {
  appDefinitions,
  formatLibrarySize,
  libraryRefreshIntervals,
  libraryScanModes,
  libraryStatsLabel,
  normalizeLibraryRefreshInterval,
  normalizeLibraryScanMode,
  normalizeLibraryScanPriority,
  normalizeMemberApps,
  type LibraryRefreshInterval,
  type LibraryScanMode,
  type LibraryScanStatus,
  type MemberAppId,
  type MemberAppLibraryAdminConfig,
  type MemberAppsConfig,
} from '../memberApps';
import { notifyLibraryScanStarted } from './LibraryScanToast';

type LibraryDraft = Record<MemberAppId, { serverUrl: string; credential: string; clearCredential: boolean }>;

function libraryDraft(initial?: MemberAppLibraryAdminConfig): LibraryDraft {
  const draft = {} as LibraryDraft;
  for (const { id } of appDefinitions)
    draft[id] = { serverUrl: initial?.[id]?.serverUrl || '', credential: '', clearCredential: false };
  return draft;
}

export function MemberAppsSettings({ initial, library, onSaved }: {
  initial?: MemberAppsConfig;
  library?: MemberAppLibraryAdminConfig;
  onSaved: () => Promise<void>;
}) {
  const [value, setValue] = useState(() => normalizeMemberApps(initial));
  const [savedLibrary, setSavedLibrary] = useState(library);
  const [draft, setDraft] = useState<LibraryDraft>(() => libraryDraft(library));
  const [refreshInterval, setRefreshInterval] = useState<LibraryRefreshInterval>(() =>
    normalizeLibraryRefreshInterval(library?.refreshInterval));
  const [scanPriority, setScanPriority] = useState<MemberAppId[]>(() =>
    normalizeLibraryScanPriority(library?.scanPriority));
  const [scanMode, setScanMode] = useState<LibraryScanMode>(() =>
    normalizeLibraryScanMode(library?.scanMode));
  // Card order is scan priority: the top card is primary, and a scan
  // falls through to the next card only when one is unavailable.
  function moveApp(id: MemberAppId, direction: -1 | 1) {
    setScanPriority(current => {
      const index = current.indexOf(id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setFeedback('');
  }
  const orderedApps = [...appDefinitions].sort(
    (a, b) => scanPriority.indexOf(a.id) - scanPriority.indexOf(b.id));
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState<MemberAppId | null>(null);
  const [testing, setTesting] = useState<MemberAppId | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<MemberAppId, { ok: boolean; message: string }>>>({});
  const [feedback, setFeedback] = useState('');
  const [failed, setFailed] = useState(false);
  // Background scan status from the server, so it survives page reloads.
  const [scanStatus, setScanStatus] = useState<LibraryScanStatus | undefined>(library?.scanStatus);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const scanRunning = Boolean(scanStatus?.running);
  useEffect(() => {
    if (!scanRunning) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const response = await fetch('/api/admin/member-apps/library-stats/status');
        const data = await response.json();
        if (cancelled || !response.ok) return;
        if (data.settings?.memberAppLibrary) setSavedLibrary(data.settings.memberAppLibrary);
        setScanStatus(data.scanStatus);
        if (!data.scanStatus?.running) {
          if (data.scanStatus?.state === 'failed') {
            setFailed(true);
            setFeedback(data.scanStatus.error || 'Library scan failed.');
          } else {
            setFailed(false);
            setFeedback('Library stats refreshed.');
          }
          await onSavedRef.current();
        }
      } catch { /* keep polling; the next tick retries */ }
    };
    const timer = setInterval(poll, 2500);
    return () => { cancelled = true; clearInterval(timer); };
  }, [scanRunning]);
  function change(next: MemberAppsConfig) { setValue(next); setFeedback(''); }
  function changeLibrary(id: MemberAppId, patch: Partial<LibraryDraft[MemberAppId]>) {
    setDraft(current => ({ ...current, [id]: { ...current[id], ...patch } }));
    // A stale result must not sit under edited connection details.
    setTestResults(current => ({ ...current, [id]: undefined }));
    setFeedback('');
  }
  async function testConnection(id: MemberAppId, name: string) {
    setTesting(id);
    setTestResults(current => ({ ...current, [id]: undefined }));
    setFeedback('');
    setFailed(false);
    try {
      // Save first so a just-typed key or address is what gets tested.
      await persist();
      const response = await fetch('/api/admin/member-apps/' + id + '/test-connection', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Could not reach the ' + name + ' server.');
      const detail = [data.serverName, data.version ? 'version ' + data.version : ''].filter(Boolean).join(', ');
      setTestResults(current => ({ ...current, [id]: { ok: true, message: 'Connected' + (detail ? ' — ' + detail : '') + '.' } }));
    } catch (error) {
      setTestResults(current => ({
        ...current,
        [id]: { ok: false, message: error instanceof Error ? error.message : 'Could not reach the ' + name + ' server.' },
      }));
    } finally { setTesting(null); }
  }
  async function persist(): Promise<boolean> {
    const response = await fetch('/api/admin/settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberApps: Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'discordInviteUrl')),
        memberAppLibrary: { ...draft, refreshInterval, scanMode, scanPriority },
      }),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Could not save app settings.');
    setValue(normalizeMemberApps(data.settings.memberApps));
    setSavedLibrary(data.settings.memberAppLibrary);
    if (data.settings.memberAppLibrary?.scanStatus) setScanStatus(data.settings.memberAppLibrary.scanStatus);
    setDraft(libraryDraft(data.settings.memberAppLibrary));
    setRefreshInterval(normalizeLibraryRefreshInterval(data.settings.memberAppLibrary?.refreshInterval));
    setScanMode(normalizeLibraryScanMode(data.settings.memberAppLibrary?.scanMode));
    setScanPriority(normalizeLibraryScanPriority(data.settings.memberAppLibrary?.scanPriority));
    return true;
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFeedback('');
    setFailed(false);
    try {
      await persist();
      await onSaved();
      setFeedback('Member apps updated.');
    } catch (error) {
      setFailed(true);
      setFeedback(error instanceof Error ? error.message : 'Could not save app settings.');
    } finally { setBusy(false); }
  }
  async function refreshStats(id: MemberAppId, name: string) {
    setRefreshing(id);
    setFeedback('');
    setFailed(false);
    try {
      // Save first so a just-typed key or address is what gets tested.
      await persist();
      // The scan is a background task: this returns 202 as soon as it
      // starts (or joins the scan already running) and polling above
      // picks up the result when it lands.
      const response = await fetch('/api/admin/member-apps/' + id + '/library-stats/refresh', { method: 'POST' });
      const data = await response.json();
      if (data.settings) {
        setSavedLibrary(data.settings.memberAppLibrary);
        setDraft(libraryDraft(data.settings.memberAppLibrary));
      }
      if (!response.ok) throw Error(data.error || 'Could not refresh ' + name + ' library stats.');
      if (data.scanStatus) setScanStatus(data.scanStatus);
      notifyLibraryScanStarted();
      // Toast announces the scan; no bottom feedback text (layout shift).
      setFeedback(data.alreadyRunning ? 'A library scan is already running.' : '');
    } catch (error) {
      setFailed(true);
      setFeedback(error instanceof Error ? error.message : 'Could not refresh ' + name + ' library stats.');
    } finally { setRefreshing(null); }
  }
  return (
    <form className="app-settings" onSubmit={save}>
      <fieldset disabled={busy || refreshing !== null || testing !== null} className="app-settings-fields">
        <div className="app-settings-grid">
          {orderedApps.map(({ id, name }, index) => {
            const saved = savedLibrary?.[id];
            const stats = saved?.stats;
            const label = libraryStatsLabel(stats);
            const testResult = testResults[id];
            return (
              <section className={'app-settings-card portal-app-' + id} key={id}>
                <div className="app-settings-card-heading">
                  <span className="portal-app-icon"><AppBrandIcon id={id} size={20} /></span>
                  <h4>{name}</h4>
                  <span className="app-library-reorder">
                    <button type="button" aria-label={'Move ' + name + ' left'} title={'Move ' + name + ' left (higher scan priority)'} disabled={index === 0} onClick={() => moveApp(id, -1)}><ArrowLeft size={13} aria-hidden="true" /></button>
                    <button type="button" aria-label={'Move ' + name + ' right'} title={'Move ' + name + ' right (lower scan priority)'} disabled={index === orderedApps.length - 1} onClick={() => moveApp(id, 1)}><ArrowRight size={13} aria-hidden="true" /></button>
                  </span>
                  <label className="app-enable"><input type="checkbox" checked={value[id].enabled} onChange={event => change({ ...value, [id]: { ...value[id], enabled: event.target.checked } })} aria-label={'Enable ' + name} /><span>Enable</span></label>
                </div>
                <p>{id === 'plex' ? 'Members request an invitation through Discord. Set the invite link in the Discord tab.' : 'Use a server that accepts your membership accounts.'}</p>
                <div className="app-settings-fields-row">
                  <label>{name} {id === 'plex' ? 'web link (optional)' : 'server link'}
                    <input type="url" value={value[id].url} disabled={!value[id].enabled} required={value[id].enabled && id !== 'plex'} maxLength={2048} placeholder={id === 'plex' ? 'https://app.plex.tv/desktop/' : 'https://' + id + '.example.org'} onChange={event => change({ ...value, [id]: { ...value[id], url: event.target.value } })} />
                  </label>
                  <label>Internal server address (optional)
                    <input type="url" value={draft[id].serverUrl} maxLength={2048} placeholder={id === 'plex' ? 'http://plex.lan:32400' : 'http://' + id + '.lan:8096'} aria-label={name + ' internal server address'} onChange={event => changeLibrary(id, { serverUrl: event.target.value })} />
                  </label>
                </div>
                <label>{id === 'plex' ? 'Plex token' : name + ' API key'} (for library size)
                  <input type="password" value={draft[id].credential} maxLength={512} autoComplete="off" placeholder={saved?.hasCredential ? '•••••••• saved' : 'Not set'} aria-label={name + ' library credential'} onChange={event => changeLibrary(id, { credential: event.target.value })} />
                  <small className="app-settings-field-note">Leave blank to keep the saved {id === 'plex' ? 'token' : 'key'}.</small>
                </label>
                <div className="app-library-stats">
                  {label
                    ? <span>{label}{stats?.fetchedAt ? ' · updated ' + new Date(stats.fetchedAt).toLocaleDateString('en-CA') : ''}</span>
                    : <span>No library stats yet.</span>}
                  {stats?.libraries && stats.libraries.length > 0 && (
                    <ul>{stats.libraries.map(libraryEntry => (
                      <li key={libraryEntry.name}>{libraryEntry.name}: {formatLibrarySize(libraryEntry.totalBytes)} · {libraryEntry.itemCount.toLocaleString('en-CA')} titles</li>
                    ))}</ul>
                  )}
                  {stats?.error && <span className="app-library-error" role="alert">{stats.error}</span>}
                  {testResult && !testResult.ok && <span className="app-library-error" role="alert">{testResult.message}</span>}
                  <span className="app-library-actions">
                    <button type="button" className={'app-library-refresh' + (testResult?.ok ? ' app-library-test-ok' : '')} disabled={refreshing !== null || testing !== null} title={testResult?.ok ? testResult.message : undefined} aria-label={testResult?.ok ? name + ' connected — test again' : 'Test ' + name + ' connection'} onClick={() => testConnection(id, name)}>
                      {testResult?.ok
                        ? <><Check size={14} aria-hidden="true" />Connected</>
                        : <><PlugZap size={14} aria-hidden="true" />{testing === id ? 'Testing…' : 'Test connection'}</>}
                    </button>
                    <button type="button" className="app-library-refresh" disabled={refreshing !== null || testing !== null || scanRunning} onClick={() => refreshStats(id, name)}>
                      <RefreshCw size={14} aria-hidden="true" className={refreshing === id || (scanRunning && (!scanStatus?.only || scanStatus.only === id)) ? 'library-scan-spinner' : undefined} />Refresh stats
                    </button>
                  </span>
                </div>
              </section>
            );
          })}
        </div>
      </fieldset>
      <div className="app-settings-save">
          <span className="app-library-scan-controls">
            <label className="app-library-interval">Library stats auto-refresh
              <select value={refreshInterval} aria-label="Library stats auto-refresh" onChange={event => { setRefreshInterval(event.target.value as LibraryRefreshInterval); setFeedback(''); }}>
                {libraryRefreshIntervals.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label className="app-library-interval">Library scan
              <select value={scanMode} aria-label="Library scan mode" onChange={event => { setScanMode(event.target.value as LibraryScanMode); setFeedback(''); }}>
                {libraryScanModes.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
          </span>
          {/* No 'Scanning…' text while running — the scan toast covers it,
              and the save row ends stay put (no layout shift). */}
          {scanStatus?.running
            ? null
            : scanStatus?.state === 'failed'
              ? <span className="app-library-scan-status app-library-error" role="alert">Last library scan failed{scanStatus.error ? ': ' + scanStatus.error : '.'}</span>
              : scanStatus?.state === 'cancelled'
                ? <span className="app-library-scan-status" role="status">Last library scan cancelled.</span>
                : scanStatus?.state === 'succeeded' && scanStatus.finishedAt
                ? <span className="app-library-scan-status" role="status">Last library scan {new Date(scanStatus.finishedAt).toLocaleString('en-CA')}.</span>
                : null}
        {feedback && <p role={failed ? 'alert' : 'status'}>{feedback}</p>}
        <button className="primary" disabled={busy || testing !== null}><Save size={16} aria-hidden="true" />{busy ? 'Saving…' : 'Save member apps'}</button>
      </div>
    </form>
  );
}
