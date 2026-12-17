import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, LoaderCircle, X } from 'lucide-react';
import {
  appDefinitions,
  libraryStatsLabel,
  type LibraryScanStatus,
  type MemberAppLibraryAdminConfig,
} from '../memberApps';

// Fired by Refresh stats / Sync now so the admin-level toast starts
// polling immediately instead of waiting for a remount.
export const libraryScanStartedEvent = 'lldap:library-scan-started';
export function notifyLibraryScanStarted() {
  window.dispatchEvent(new Event(libraryScanStartedEvent));
}

const dismissedStorageKey = 'lldap_library_scan_toast_dismissed';

export function scanToastKey(status?: LibraryScanStatus | null): string {
  if (!status) return '';
  return [status.state, status.startedAt || '', status.finishedAt || ''].join('|');
}

// Running scans always show. A finished scan shows when this session
// watched it run, or when it finished recently enough that a reload /
// return to the admin area should still surface the result.
export function scanToastVisible(
  status: LibraryScanStatus | null | undefined,
  now: number,
  dismissedKey: string,
  witnessedRunning: boolean,
): boolean {
  if (!status || status.state === 'idle') return false;
  if (scanToastKey(status) === dismissedKey) return false;
  if (status.running) return true;
  const finished = status.finishedAt ? Date.parse(status.finishedAt) : NaN;
  const age = Number.isFinite(finished) ? now - finished : Infinity;
  if (status.state === 'succeeded' || status.state === 'cancelled') return witnessedRunning || age < 60_000;
  if (status.state === 'failed') return witnessedRunning || age < 15 * 60_000;
  return false;
}

function elapsedLabel(startedAt: string | null, now: number): string {
  if (!startedAt) return '';
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  if (!Number.isFinite(seconds)) return '';
  const minutes = Math.floor(seconds / 60);
  return minutes > 0
    ? minutes + 'm ' + String(seconds % 60).padStart(2, '0') + 's'
    : seconds + 's';
}

// Floating scan progress, mounted once at the admin level so it stays
// put across admin tabs and reappears with live progress when the
// admin returns. Polls only while a scan is running (plus one status
// check on mount and whenever a scan is kicked off).
export function LibraryScanToast({ initialStatus, initialLibrary }: {
  initialStatus?: LibraryScanStatus | null;
  initialLibrary?: MemberAppLibraryAdminConfig | null;
} = {}) {
  const [status, setStatus] = useState<LibraryScanStatus | null>(initialStatus ?? null);
  const [library, setLibrary] = useState<MemberAppLibraryAdminConfig | null>(initialLibrary ?? null);
  const [dismissedKey, setDismissedKey] = useState(() => {
    try { return sessionStorage.getItem(dismissedStorageKey) || ''; } catch { return ''; }
  });
  const [minimized, setMinimized] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const witnessedRunning = useRef(Boolean(initialStatus?.running));

  const check = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/member-apps/library-stats/status');
      if (!response.ok) return;
      const data = await response.json();
      if (data.settings?.memberAppLibrary) setLibrary(data.settings.memberAppLibrary);
      if (data.scanStatus) {
        if (data.scanStatus.running) witnessedRunning.current = true;
        setStatus(data.scanStatus);
      }
    } catch { /* next poll or mount retries */ }
  }, []);

  // Initial check: reload / return mid-scan shows progress right away.
  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    const onStarted = () => { setMinimized(false); void check(); };
    window.addEventListener(libraryScanStartedEvent, onStarted);
    return () => window.removeEventListener(libraryScanStartedEvent, onStarted);
  }, [check]);

  const running = Boolean(status?.running);
  useEffect(() => {
    if (!running) return;
    const poll = setInterval(() => { void check(); }, 2500);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [running, check]);

  const dismiss = useCallback(() => {
    const key = scanToastKey(status);
    setDismissedKey(key);
    try { sessionStorage.setItem(dismissedStorageKey, key); } catch { /* private mode */ }
  }, [status]);

  const [cancelling, setCancelling] = useState(false);
  async function cancelScan() {
    // Existing admin confirm pattern (window.confirm, as in member delete).
    if (!window.confirm('Cancel the running library scan? Your saved library stats stay as they are.')) return;
    setCancelling(true);
    try {
      await fetch('/api/admin/member-apps/library-stats/cancel', { method: 'POST' });
      await check();
    } catch { /* polling will surface the outcome */ }
    finally { setCancelling(false); }
  }

  // Success/cancelled auto-dismiss; failure stays until dismissed.
  const visible = scanToastVisible(status, now, dismissedKey, witnessedRunning.current);
  useEffect(() => {
    if (!visible || (status?.state !== 'succeeded' && status?.state !== 'cancelled')) return;
    const timer = setTimeout(dismiss, 6000);
    return () => clearTimeout(timer);
  }, [visible, status?.state, dismiss]);

  if (!visible || !status) return null;
  const sourceId = status.only || status.source || status.summary?.source || null;
  const sourceName = appDefinitions.find(app => app.id === sourceId)?.name;
  const statsLabel = sourceId ? libraryStatsLabel(library?.[sourceId]?.stats) : '';
  const elapsed = elapsedLabel(status.startedAt, now);

  if (minimized) {
    return (
      <button
        type="button"
        className={'library-scan-toast library-scan-toast-minimized library-scan-toast-' + status.state}
        onClick={() => setMinimized(false)}
        aria-label="Expand library scan status"
      >
        {running
          ? <LoaderCircle size={15} className="library-scan-spinner" aria-hidden="true" />
          : status.state === 'failed'
            ? <AlertTriangle size={15} aria-hidden="true" />
            : <CheckCircle2 size={15} aria-hidden="true" />}
        <span>{running ? 'Scanning…' : status.state === 'failed' ? 'Scan failed' : status.state === 'cancelled' ? 'Scan cancelled' : 'Scan complete'}</span>
        <ChevronUp size={14} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div
      className={'library-scan-toast library-scan-toast-' + status.state}
      role={status.state === 'failed' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <div className="library-scan-toast-head">
        <span className="library-scan-toast-icon">
          {running
            ? <LoaderCircle size={15} className="library-scan-spinner" aria-hidden="true" />
            : status.state === 'failed'
              ? <AlertTriangle size={15} aria-hidden="true" />
              : <CheckCircle2 size={15} aria-hidden="true" />}
        </span>
        <strong>
          {running
            ? 'Scanning library…'
            : status.state === 'failed'
              ? 'Library scan failed'
              : status.state === 'cancelled'
                ? 'Library scan cancelled'
                : 'Library scan complete'}
        </strong>
        <span className="library-scan-toast-actions">
          <button type="button" onClick={() => setMinimized(true)} aria-label="Minimize library scan status">
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          <button type="button" onClick={dismiss} aria-label="Dismiss library scan status">
            <X size={15} aria-hidden="true" />
          </button>
        </span>
      </div>
      <p>
        {running
          ? [sourceName ? sourceName + ' library' : 'Checking connected sources', elapsed ? elapsed + ' elapsed' : '']
              .filter(Boolean).join(' · ')
          : status.state === 'failed'
            ? status.error || 'The library scan did not finish.'
              : status.state === 'cancelled'
                ? 'Saved library stats were kept.'
                : [sourceName ? sourceName + ' library' : 'Library', statsLabel].filter(Boolean).join(' · ')}
      </p>
      {running && (
        <>
          <div className="library-scan-progress" aria-hidden="true"><span /></div>
          <button
            type="button"
            className="library-scan-cancel"
            onClick={cancelScan}
            disabled={cancelling}
          >
            {cancelling ? 'Cancelling…' : 'Cancel scan'}
          </button>
        </>
      )}
    </div>
  );
}
