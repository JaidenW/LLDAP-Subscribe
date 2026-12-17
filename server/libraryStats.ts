import {
  appDefinitions,
  normalizeLibraryRefreshInterval,
  normalizeLibraryScanMode,
  normalizeLibraryScanPriority,
  type LibraryRefreshInterval,
  type LibraryScanMode,
  type LibraryScanStatus,
  type LibraryStats,
  type MemberAppId,
  type MemberAppsConfig,
} from '../src/memberApps.ts';

// Server-only library connection for one member app. The credential is
// stored with the other server secrets (Stripe/LDAP/Discord) in the
// settings database and is never sent to any client.
export interface MemberAppLibraryConfig {
  // Optional internal/LAN address for the scan; blank uses the app link.
  serverUrl: string;
  credential: string;
  stats?: LibraryStats | null;
}
export type MemberAppLibrarySettings = Partial<Record<MemberAppId, MemberAppLibraryConfig>> & {
  // Auto-refresh cadence for cached stats; absent means monthly.
  refreshInterval?: LibraryRefreshInterval;
  // Estimate (sampled, fast) or exact (full scan); absent means estimate.
  scanMode?: LibraryScanMode;
  // Source order for scans; absent means Emby, Jellyfin, Plex.
  scanPriority?: MemberAppId[];
  // Source whose stats are currently displayed (last winning scan).
  // Kept when every source fails so last good totals stay up.
  statsSource?: MemberAppId | null;
  // Persisted background scan state (running/last result) for the admin
  // UI; a running flag left by a server restart is cleared as stale.
  scanStatus?: LibraryScanStatus | null;
};

// Stats are a full library scan, so refresh infrequently: cached totals
// are served until the configured interval (monthly by default) passes.
// Manual refresh (admin button or Sync now) can force it sooner.
const DAY_MS = 24 * 60 * 60 * 1000;
export const LIBRARY_STATS_INTERVAL_MS: Record<LibraryRefreshInterval, number> = {
  never: Number.POSITIVE_INFINITY,
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
  monthly: 30 * DAY_MS,
};
// A failed scan retries sooner than a monthly rescan would, but never
// more often than the chosen interval for daily/weekly.
const LIBRARY_STATS_FAILURE_BACKOFF_MS = 7 * DAY_MS;
const REQUEST_TIMEOUT_MS = 30_000;
// A connection test is one lightweight ping, so it gives up sooner.
const TEST_TIMEOUT_MS = 10_000;
const PAGE_SIZE = 500;
// Estimate scans sample at most this many items, in evenly spaced chunks
// across the library, instead of paging through everything.
const SAMPLE_BUDGET = 1000;
const SAMPLE_CHUNKS = 5;
// No maximum library size: scans paginate until the server runs out of
// items, however large the library. Per-request timeouts and scan
// cancellation still bound a hung or unwanted scan.

export function libraryStatsStale(
  stats: LibraryStats | null | undefined,
  now = Date.now(),
  interval: LibraryRefreshInterval = 'monthly',
): boolean {
  const maxAge = LIBRARY_STATS_INTERVAL_MS[normalizeLibraryRefreshInterval(interval)];
  // Never means manual only: even missing stats wait for a forced scan.
  if (!Number.isFinite(maxAge)) return false;
  const fetched = stats?.fetchedAt ? Date.parse(stats.fetchedAt) : NaN;
  if (Number.isFinite(fetched) && now - fetched < maxAge) return false;
  // A failed scan backs off before retrying; manual refresh overrides.
  const backoff = Math.min(maxAge, LIBRARY_STATS_FAILURE_BACKOFF_MS);
  const failed = stats?.errorAt ? Date.parse(stats.errorAt) : NaN;
  if (Number.isFinite(failed) && now - failed < backoff) return false;
  return true;
}

function sizeOf(value: unknown): number {
  const size = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(size) && size > 0 ? size : 0;
}

// Jellyfin/Emby /Items page: sum every media source size.
export function sumMediaBrowserItems(items: unknown): { totalBytes: number; itemCount: number } {
  let totalBytes = 0;
  let itemCount = 0;
  if (!Array.isArray(items)) return { totalBytes, itemCount };
  for (const item of items) {
    itemCount += 1;
    const sources = (item as { MediaSources?: unknown })?.MediaSources;
    if (!Array.isArray(sources)) continue;
    for (const source of sources) totalBytes += sizeOf((source as { Size?: unknown })?.Size);
  }
  return { totalBytes, itemCount };
}

// Plex /library/sections/{id}/all page: sum every media part size.
export function sumPlexItems(items: unknown): { totalBytes: number; itemCount: number } {
  let totalBytes = 0;
  let itemCount = 0;
  if (!Array.isArray(items)) return { totalBytes, itemCount };
  for (const item of items) {
    itemCount += 1;
    const media = (item as { Media?: unknown })?.Media;
    if (!Array.isArray(media)) continue;
    for (const entry of media) {
      const parts = (entry as { Part?: unknown })?.Part;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) totalBytes += sizeOf((part as { size?: unknown })?.size);
    }
  }
  return { totalBytes, itemCount };
}

// Evenly spaced sample windows across [0, total): up to `chunks` windows
// of ceil(budget/chunks) items, never overlapping or past the end, so a
// sample is not biased by whatever sorts first. A library no bigger
// than the budget is one window covering everything (an exact scan).
export function sampleChunks(
  total: number,
  budget = SAMPLE_BUDGET,
  chunks = SAMPLE_CHUNKS,
): { start: number; size: number }[] {
  if (!Number.isFinite(total) || total <= 0) return [];
  if (total <= budget) return [{ start: 0, size: total }];
  const size = Math.ceil(budget / chunks);
  const windows: { start: number; size: number }[] = [];
  let lastEnd = 0;
  for (let index = 0; index < chunks; index += 1) {
    const start = Math.max(lastEnd, Math.min(Math.floor((total * index) / chunks), total - size));
    const windowSize = Math.min(size, total - start);
    if (windowSize <= 0) continue;
    windows.push({ start, size: windowSize });
    lastEnd = start + windowSize;
  }
  return windows;
}

// Sampled sizes for estimate scans: only items with a real size count
// toward the average; missing/zero sizes are excluded, not averaged in.
function mediaBrowserSample(items: unknown): { totalBytes: number; sizedCount: number } {
  let totalBytes = 0;
  let sizedCount = 0;
  if (!Array.isArray(items)) return { totalBytes, sizedCount };
  for (const item of items) {
    const sources = (item as { MediaSources?: unknown })?.MediaSources;
    if (!Array.isArray(sources)) continue;
    let bytes = 0;
    for (const source of sources) bytes += sizeOf((source as { Size?: unknown })?.Size);
    if (bytes > 0) { totalBytes += bytes; sizedCount += 1; }
  }
  return { totalBytes, sizedCount };
}

function plexSample(items: unknown): { totalBytes: number; sizedCount: number } {
  let totalBytes = 0;
  let sizedCount = 0;
  if (!Array.isArray(items)) return { totalBytes, sizedCount };
  for (const item of items) {
    const media = (item as { Media?: unknown })?.Media;
    if (!Array.isArray(media)) continue;
    let bytes = 0;
    for (const entry of media) {
      const parts = (entry as { Part?: unknown })?.Part;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) bytes += sizeOf((part as { size?: unknown })?.size);
    }
    if (bytes > 0) { totalBytes += bytes; sizedCount += 1; }
  }
  return { totalBytes, sizedCount };
}

type FetchFn = typeof fetch;

export class LibraryScanCancelled extends Error {
  constructor() { super('Library scan cancelled.'); this.name = 'LibraryScanCancelled'; }
}

async function getJson(fetchFn: FetchFn, url: string, headers: Record<string, string>, label: string, timeoutMs = REQUEST_TIMEOUT_MS, signal?: AbortSignal) {
  if (signal?.aborted) throw new LibraryScanCancelled();
  let response: Response;
  try {
    response = await fetchFn(url, {
      headers: { Accept: 'application/json', ...headers },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      redirect: 'follow',
    });
  } catch {
    if (signal?.aborted) throw new LibraryScanCancelled();
    // Never echo the address or credential back in errors.
    throw Error('Could not reach the ' + label + ' server. Check the server address.');
  }
  if (response.status === 401 || response.status === 403)
    throw Error('The ' + label + ' server rejected the credential. Check the API key or token.');
  if (!response.ok)
    throw Error('The ' + label + ' server answered HTTP ' + response.status + '.');
  try {
    return await response.json();
  } catch {
    throw Error('The ' + label + ' server did not return library data. Check the server address.');
  }
}

function baseUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw Error('Server address must be a full HTTP or HTTPS address without embedded credentials.');
  return serverUrl.replace(/\/+$/, '');
}

async function fetchMediaBrowserStats(id: 'emby' | 'jellyfin', serverUrl: string, credential: string, fetchFn: FetchFn, signal?: AbortSignal, mode: LibraryScanMode = 'estimate') {
  const name = id === 'emby' ? 'Emby' : 'Jellyfin';
  const base = baseUrl(serverUrl);
  const headers = {
    'X-Emby-Token': credential,
    Authorization: 'MediaBrowser Token="' + credential + '"',
  };
  const fetchPage = async (startIndex: number, limit: number) => {
    const params = new URLSearchParams({
      Recursive: 'true',
      IncludeItemTypes: 'Movie,Episode,Audio,Video,Book',
      Fields: 'MediaSources',
      StartIndex: String(startIndex),
      Limit: String(limit),
      EnableTotalRecordCount: 'true',
    });
    const data = await getJson(fetchFn, base + '/Items?' + params, headers, name, REQUEST_TIMEOUT_MS, signal) as {
      Items?: unknown; TotalRecordCount?: number;
    };
    return { items: Array.isArray(data.Items) ? data.Items : [], total: data.TotalRecordCount };
  };
  let probe: { items: unknown[]; total?: number } | null = null;
  if (mode === 'estimate') {
    // Probe with the first sample chunk to learn the library size.
    const probeSize = Math.ceil(SAMPLE_BUDGET / SAMPLE_CHUNKS);
    probe = await fetchPage(0, probeSize);
    const probeTotal = probe.total;
    if (typeof probeTotal === 'number' && Number.isFinite(probeTotal) && probeTotal > SAMPLE_BUDGET) {
      let sampleBytes = 0;
      let sizedCount = 0;
      const addSample = (items: unknown) => {
        const sampled = mediaBrowserSample(items);
        sampleBytes += sampled.totalBytes;
        sizedCount += sampled.sizedCount;
      };
      addSample(probe.items);
      // Remaining chunks are spread across the rest of the library.
      for (const chunk of sampleChunks(probeTotal).slice(1))
        addSample((await fetchPage(chunk.start, chunk.size)).items);
      if (!sizedCount)
        throw Error('The ' + name + ' server returned no sized library items to estimate from.');
      return {
        totalBytes: Math.round((sampleBytes / sizedCount) * probeTotal),
        itemCount: probeTotal,
        estimated: true,
        sampleSize: sizedCount,
      };
    }
    // Small library (or no total reported): fall through to the exact
    // scan below, which is already cheap at this size. The probe items
    // are the first exact page, so they are reused, not refetched:
    // discarding them cost an extra request and, for a library the
    // probe already covered, a second fetch of the same items.
  }
  let totalBytes = 0;
  let itemCount = 0;
  let offset = 0;
  let knownTotal: number | undefined;
  if (probe) {
    const summed = sumMediaBrowserItems(probe.items);
    totalBytes += summed.totalBytes;
    itemCount += summed.itemCount;
    offset = probe.items.length;
    if (typeof probe.total === 'number' && Number.isFinite(probe.total)) knownTotal = probe.total;
  }
  while (knownTotal === undefined || itemCount < knownTotal) {
    const { items, total } = await fetchPage(offset, PAGE_SIZE);
    if (typeof total === 'number' && Number.isFinite(total)) knownTotal = total;
    const summed = sumMediaBrowserItems(items);
    totalBytes += summed.totalBytes;
    itemCount += summed.itemCount;
    offset += items.length;
    if (!items.length) break;
    if (knownTotal !== undefined && itemCount >= knownTotal) break;
    // A short page only ends the scan when no total was reported;
    // with a known total still outstanding it may be a capped page.
    if (knownTotal === undefined && items.length < PAGE_SIZE) break;
  }
  return { totalBytes, itemCount };
}

async function fetchPlexStats(serverUrl: string, credential: string, fetchFn: FetchFn, signal?: AbortSignal, mode: LibraryScanMode = 'estimate') {
  const base = baseUrl(serverUrl);
  const headers = { 'X-Plex-Token': credential };
  const sectionsData = await getJson(fetchFn, base + '/library/sections', headers, 'Plex', REQUEST_TIMEOUT_MS, signal) as {
    MediaContainer?: { Directory?: { key?: string; title?: string }[] };
  };
  const sections = (sectionsData.MediaContainer?.Directory || []).filter(section => section.key);
  if (!sections.length) throw Error('The Plex server reported no libraries.');
  const fetchSectionPage = async (key: string, start: number, size: number) => {
    const params = new URLSearchParams({
      'X-Plex-Container-Start': String(start),
      'X-Plex-Container-Size': String(size),
    });
    const data = await getJson(
      fetchFn,
      base + '/library/sections/' + encodeURIComponent(key) + '/all?' + params,
      headers,
      'Plex',
      REQUEST_TIMEOUT_MS,
      signal,
    ) as { MediaContainer?: { Metadata?: unknown; totalSize?: number; size?: number } };
    return {
      items: Array.isArray(data.MediaContainer?.Metadata) ? data.MediaContainer.Metadata : [],
      total: data.MediaContainer?.totalSize,
    };
  };
  if (mode === 'estimate') {
    // Probe each library for its item count (one item per request).
    const probed: { key: string; title: string; total: number }[] = [];
    let grandTotal = 0;
    let countable = true;
    for (const section of sections) {
      const { total } = await fetchSectionPage(section.key!, 0, 1);
      if (typeof total !== 'number' || !Number.isFinite(total)) { countable = false; break; }
      probed.push({ key: section.key!, title: section.title || 'Library', total });
      grandTotal += total;
    }
    if (countable && grandTotal > SAMPLE_BUDGET) {
      // Share the sample budget across libraries in proportion to their
      // size (a small minimum each), sampling evenly within each one.
      let totalBytes = 0;
      let sizedCount = 0;
      const libraries: NonNullable<LibraryStats['libraries']> = [];
      for (const section of probed) {
        const budget = Math.min(section.total, Math.max(20, Math.round(SAMPLE_BUDGET * section.total / grandTotal)));
        let sampleBytes = 0;
        let sectionSized = 0;
        for (const chunk of sampleChunks(section.total, budget)) {
          const sampled = plexSample((await fetchSectionPage(section.key, chunk.start, chunk.size)).items);
          sampleBytes += sampled.totalBytes;
          sectionSized += sampled.sizedCount;
        }
        // A library with no sized sample contributes its titles but no
        // bytes; the scan only fails if nothing anywhere was sized.
        const libraryBytes = sectionSized ? Math.round((sampleBytes / sectionSized) * section.total) : 0;
        totalBytes += libraryBytes;
        sizedCount += sectionSized;
        libraries.push({ name: section.title, totalBytes: libraryBytes, itemCount: section.total });
      }
      if (!sizedCount)
        throw Error('The Plex server returned no sized library items to estimate from.');
      return { totalBytes, itemCount: grandTotal, libraries, estimated: true, sampleSize: sizedCount };
    }
    // Small library (or a library that will not report its size): fall
    // through to the exact scan below.
  }
  let totalBytes = 0;
  let itemCount = 0;
  const libraries: NonNullable<LibraryStats['libraries']> = [];
  for (const section of sections) {
    let libraryBytes = 0;
    let libraryCount = 0;
    for (let page = 0; ; page += 1) {
      const { items, total } = await fetchSectionPage(section.key!, page * PAGE_SIZE, PAGE_SIZE);
      const summed = sumPlexItems(items);
      libraryBytes += summed.totalBytes;
      libraryCount += summed.itemCount;
      if (items.length < PAGE_SIZE) break;
      if (typeof total === 'number' && libraryCount >= total) break;
    }
    totalBytes += libraryBytes;
    itemCount += libraryCount;
    libraries.push({ name: section.title || 'Library', totalBytes: libraryBytes, itemCount: libraryCount });
  }
  return { totalBytes, itemCount, libraries };
}

export async function fetchLibraryStats(
  id: MemberAppId,
  serverUrl: string,
  credential: string,
  fetchFn: FetchFn = fetch,
  signal?: AbortSignal,
  mode: LibraryScanMode = 'estimate',
): Promise<LibraryStats> {
  const result = id === 'plex'
    ? await fetchPlexStats(serverUrl, credential, fetchFn, signal, mode)
    : await fetchMediaBrowserStats(id, serverUrl, credential, fetchFn, signal, mode);
  return { ...result, fetchedAt: new Date().toISOString() };
}

// Where to query an app: the internal server address when set (LAN, no
// internet round-trip), otherwise its existing server/app link. For Plex
// one of the two must point at the Plex Media Server itself, since
// app.plex.tv cannot be scanned.
export function libraryServerUrl(
  id: MemberAppId,
  config: MemberAppLibraryConfig | undefined,
  memberApps: MemberAppsConfig,
): string {
  return config?.serverUrl || memberApps[id].url;
}

function unscannableReason(id: MemberAppId, serverUrl: string, purpose = 'library stats'): string {
  if (id !== 'plex') return '';
  try {
    if (new URL(serverUrl).hostname === 'app.plex.tv')
      return 'Plex ' + purpose + ' need an internal server address pointing at your Plex Media Server (for example http://plex.lan:32400); app.plex.tv cannot be scanned.';
  } catch { /* invalid address fails in the fetcher with its own message */ }
  return '';
}

export interface LibraryConnectionTest {
  ok: true;
  serverName?: string;
  version?: string;
}

function cleanField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : undefined;
}

// Lightweight authenticated ping for the admin Test connection button:
// one request, short timeout, no library scan and nothing cached. Only
// the server name/version come back; the credential stays in the header.
export async function testLibraryConnection(
  id: MemberAppId,
  serverUrl: string,
  credential: string,
  fetchFn: FetchFn = fetch,
): Promise<LibraryConnectionTest> {
  const reason = unscannableReason(id, serverUrl, 'connection tests');
  if (reason) throw Error(reason);
  const base = baseUrl(serverUrl);
  if (id === 'plex') {
    const data = await getJson(fetchFn, base + '/identity', { 'X-Plex-Token': credential }, 'Plex', TEST_TIMEOUT_MS) as {
      MediaContainer?: { friendlyName?: unknown; version?: unknown };
    };
    if (!data.MediaContainer)
      throw Error('The Plex server did not return library data. Check the server address.');
    return { ok: true, serverName: cleanField(data.MediaContainer.friendlyName), version: cleanField(data.MediaContainer.version) };
  }
  const name = id === 'emby' ? 'Emby' : 'Jellyfin';
  const headers = {
    'X-Emby-Token': credential,
    Authorization: 'MediaBrowser Token="' + credential + '"',
  };
  const data = await getJson(fetchFn, base + '/System/Info', headers, name, TEST_TIMEOUT_MS) as {
    ServerName?: unknown; Version?: unknown;
  };
  const serverName = cleanField(data.ServerName);
  const version = cleanField(data.Version);
  if (!serverName && !version)
    throw Error('The ' + name + ' server did not return library data. Check the server address.');
  return { ok: true, serverName, version };
}

export interface LibraryRefreshSummary {
  refreshed: MemberAppId[];
  skipped: MemberAppId[];
  failed: { id: MemberAppId; error: string }[];
  // Winning source for this cycle (fresh scan or fresh cache), if any.
  source: MemberAppId | null;
}

// Refresh cached stats following scan priority: try the highest-priority
// configured source first and stop at the first success (or fresh cache),
// falling through to the next source only when one is unavailable. One
// successful scan per cycle. Without force, only stale (past the
// configured interval, or missing) stats are rescanned. Last good totals
// stay visible with the error when a scan fails, and the displayed source
// only changes on a win, so total failure keeps the previous totals up.
// A per-app refresh (only) always scans that specific app.
export async function refreshLibraryStats(
  current: MemberAppLibrarySettings | undefined,
  memberApps: MemberAppsConfig,
  options: { force?: boolean; only?: MemberAppId; fetchFn?: FetchFn; now?: number; signal?: AbortSignal } = {},
): Promise<{ settings: MemberAppLibrarySettings; summary: LibraryRefreshSummary }> {
  const settings: MemberAppLibrarySettings = { ...current };
  const summary: LibraryRefreshSummary = { refreshed: [], skipped: [], failed: [], source: null };
  const order = options.only ? [options.only] : normalizeLibraryScanPriority(current?.scanPriority);
  for (const id of order) {
    const config = settings[id];
    const serverUrl = libraryServerUrl(id, config, memberApps);
    if (!config?.credential || !serverUrl) { summary.skipped.push(id); continue; }
    if (!options.force && !libraryStatsStale(config.stats, options.now, current?.refreshInterval)) {
      summary.skipped.push(id);
      // Fresh cached totals win without a scan. Stats in failure backoff
      // with no successful scan yet do not: try the next source instead.
      if (!options.only && config.stats?.fetchedAt && config.stats.totalBytes > 0) {
        summary.source = id;
        break;
      }
      continue;
    }
    try {
      const reason = unscannableReason(id, serverUrl);
      if (reason) throw Error(reason);
      const stats = await fetchLibraryStats(id, serverUrl, config.credential, options.fetchFn, options.signal, normalizeLibraryScanMode(current?.scanMode));
      settings[id] = { ...config, stats };
      summary.refreshed.push(id);
      summary.source = id;
      break;
    } catch (error) {
      // Cancellation discards the whole cycle: no partial stats, no
      // failure recorded against the source, no fallthrough.
      if (error instanceof LibraryScanCancelled || options.signal?.aborted)
        throw new LibraryScanCancelled();
      const message = error instanceof Error ? error.message : 'Library scan failed.';
      settings[id] = {
        ...config,
        stats: {
          totalBytes: config.stats?.totalBytes || 0,
          itemCount: config.stats?.itemCount || 0,
          fetchedAt: config.stats?.fetchedAt || '',
          estimated: config.stats?.estimated,
          sampleSize: config.stats?.sampleSize,
          libraries: config.stats?.libraries,
          error: message,
          errorAt: new Date(options.now ?? Date.now()).toISOString(),
        },
      };
      summary.failed.push({ id, error: message });
      // Fall through to the next source in priority order.
    }
  }
  // Sources after the winner were not needed this cycle.
  for (const id of order)
    if (id !== summary.source && !summary.refreshed.includes(id)
      && !summary.skipped.includes(id) && !summary.failed.some(entry => entry.id === id))
      summary.skipped.push(id);
  if (summary.source && !options.only) settings.statsSource = summary.source;
  return { settings, summary };
}

// --- Background scan task -------------------------------------------------
// A full library scan can take a while, so manual refresh, Sync now and
// the periodic check all start it as a background task and return right
// away. Single-flight: while one scan runs, further requests join it
// (alreadyRunning) instead of starting a second scan. Status is persisted
// in settings, so it survives page reloads; a running flag with no live
// scan in this process means the server restarted mid-scan and is stale.
export type { LibraryScanStatus };

const idleScanStatus = (): LibraryScanStatus => ({
  state: 'idle', running: false, startedAt: null, finishedAt: null,
  source: null, only: null, trigger: null, error: null, summary: null,
});

let activeScanDone: Promise<{ status: LibraryScanStatus; summary: LibraryRefreshSummary | null }> | null = null;
let activeScanStatus: LibraryScanStatus | null = null;
let activeScanController: AbortController | null = null;

// Cancel the running scan, if any. The scan's fetches abort, its status
// lands as cancelled with last-good stats kept, and the single-flight
// slot clears so a new scan can start right away.
export function cancelLibraryStatsScan(): { cancelled: boolean; status: LibraryScanStatus | null } {
  if (!activeScanDone || !activeScanController || !activeScanStatus)
    return { cancelled: false, status: activeScanStatus ? { ...activeScanStatus } : null };
  activeScanController.abort();
  return { cancelled: true, status: { ...activeScanStatus } };
}

export function normalizeLibraryScanStatus(
  value: LibraryScanStatus | null | undefined,
  active = Boolean(activeScanDone),
): LibraryScanStatus {
  if (!value || typeof value !== 'object') return idleScanStatus();
  const status: LibraryScanStatus = {
    state: ['idle', 'running', 'succeeded', 'failed', 'cancelled'].includes(value.state) ? value.state : 'idle',
    running: Boolean(value.running),
    startedAt: typeof value.startedAt === 'string' ? value.startedAt : null,
    finishedAt: typeof value.finishedAt === 'string' ? value.finishedAt : null,
    source: appDefinitions.some(app => app.id === value.source) ? value.source : null,
    only: appDefinitions.some(app => app.id === value.only) ? value.only : null,
    trigger: typeof value.trigger === 'string' ? value.trigger : null,
    error: typeof value.error === 'string' ? value.error : null,
    summary: value.summary && typeof value.summary === 'object' ? value.summary : null,
  };
  if (status.running && !active) {
    // No live scan owns this flag: the server restarted mid-scan.
    return {
      ...status, state: 'failed', running: false,
      error: 'Library scan was interrupted by a server restart.',
    };
  }
  if (status.running) status.state = 'running';
  return status;
}

export function currentLibraryScanStatus(
  settings?: MemberAppLibrarySettings,
): LibraryScanStatus {
  if (activeScanDone && activeScanStatus) return { ...activeScanStatus };
  return normalizeLibraryScanStatus(settings?.scanStatus);
}

// Persisted settings with a stale running flag cleared, or null when
// there is nothing to clear. Called on startup and status reads.
export function clearStaleLibraryScanStatus(
  settings: MemberAppLibrarySettings | undefined,
  now = Date.now(),
): MemberAppLibrarySettings | null {
  if (!settings?.scanStatus?.running || activeScanDone) return null;
  return {
    ...settings,
    scanStatus: {
      ...normalizeLibraryScanStatus(settings.scanStatus, false),
      finishedAt: new Date(now).toISOString(),
    },
  };
}

// Whether the periodic check should start a scan: mirrors the priority
// walk, so fresh cached totals (or nothing configured) mean no scan.
export function libraryScanDue(
  settings: MemberAppLibrarySettings | undefined,
  memberApps: MemberAppsConfig,
  now = Date.now(),
): boolean {
  for (const id of normalizeLibraryScanPriority(settings?.scanPriority)) {
    const config = settings?.[id];
    if (!config?.credential || !libraryServerUrl(id, config, memberApps)) continue;
    if (libraryStatsStale(config.stats, now, settings?.refreshInterval)) return true;
    if (config.stats?.fetchedAt && config.stats.totalBytes > 0) return false;
  }
  return false;
}

export interface LibraryScanDeps {
  getSettings: () => {
    memberAppLibrary?: MemberAppLibrarySettings;
    memberApps: MemberAppsConfig;
  };
  saveLibrary: (library: MemberAppLibrarySettings) => void;
  force?: boolean;
  only?: MemberAppId;
  trigger?: string;
  fetchFn?: FetchFn;
  now?: number | (() => number);
  onFinish?: (status: LibraryScanStatus) => void;
}

export interface LibraryScanStart {
  started: boolean;
  alreadyRunning: boolean;
  status: LibraryScanStatus;
  done: Promise<{ status: LibraryScanStatus; summary: LibraryRefreshSummary | null }>;
}

export function startLibraryStatsScan(deps: LibraryScanDeps): LibraryScanStart {
  if (activeScanDone && activeScanStatus)
    return { started: false, alreadyRunning: true, status: { ...activeScanStatus }, done: activeScanDone };
  const nowMs = () => (typeof deps.now === 'function' ? deps.now() : deps.now ?? Date.now());
  const snapshot = deps.getSettings();
  const status: LibraryScanStatus = {
    state: 'running', running: true,
    startedAt: new Date(nowMs()).toISOString(), finishedAt: null,
    source: deps.only || null, only: deps.only || null,
    trigger: deps.trigger || 'manual', error: null, summary: null,
  };
  activeScanStatus = status;
  const controller = new AbortController();
  activeScanController = controller;
  const save = (library: MemberAppLibrarySettings) => {
    try { deps.saveLibrary(library); }
    catch (error) { console.error('Library scan status save error:', error); }
  };
  save({ ...snapshot.memberAppLibrary, scanStatus: status });
  activeScanDone = (async () => {
    let summary: LibraryRefreshSummary | null = null;
    let resultSettings: MemberAppLibrarySettings | null = null;
    try {
      const result = await refreshLibraryStats(snapshot.memberAppLibrary, snapshot.memberApps, {
        force: deps.force, only: deps.only, fetchFn: deps.fetchFn, now: nowMs(), signal: controller.signal,
      });
      resultSettings = result.settings;
      summary = result.summary;
      status.source = summary.source || deps.only || null;
      status.summary = summary;
      if (summary.failed.length && !summary.source) {
        status.state = 'failed';
        status.error = summary.failed[0].error;
      } else {
        status.state = 'succeeded';
        status.error = null;
      }
    } catch (error) {
      if (error instanceof LibraryScanCancelled || controller.signal.aborted) {
        // Cancelled: resultSettings stays null, so nothing partial is
        // merged and last-good totals remain exactly as they were.
        status.state = 'cancelled';
        status.error = null;
        summary = null;
      } else {
        status.state = 'failed';
        status.error = error instanceof Error ? error.message : 'Library scan failed.';
      }
    }
    status.running = false;
    status.finishedAt = new Date(nowMs()).toISOString();
    // Merge into the freshest settings so a save during the scan is not
    // reverted; stats only land if that app's connection is unchanged.
    const fresh = deps.getSettings().memberAppLibrary;
    const merged: MemberAppLibrarySettings = { ...fresh, scanStatus: { ...status } };
    if (resultSettings) {
      for (const { id } of appDefinitions) {
        const scanned = resultSettings[id];
        const before = snapshot.memberAppLibrary?.[id];
        const current = fresh?.[id];
        if (scanned && current
          && current.credential === before?.credential
          && current.serverUrl === before?.serverUrl)
          merged[id] = { ...current, stats: scanned.stats };
      }
      if (summary?.source && !deps.only) merged.statsSource = summary.source;
    }
    save(merged);
    try { deps.onFinish?.({ ...status }); } catch { /* audit only */ }
    return { status: { ...status }, summary };
  })().finally(() => {
    activeScanDone = null;
    activeScanStatus = null;
    activeScanController = null;
  });
  return { started: true, alreadyRunning: false, status: { ...status }, done: activeScanDone };
}
