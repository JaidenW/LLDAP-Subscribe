export const appDefinitions = [
  { id: 'emby', name: 'Emby', androidUrl: 'https://play.google.com/store/apps/details?id=com.mb.android', iosUrl: 'https://apps.apple.com/app/emby/id992180193' },
  { id: 'jellyfin', name: 'Jellyfin', androidUrl: 'https://play.google.com/store/apps/details?id=org.jellyfin.mobile', iosUrl: 'https://apps.apple.com/app/jellyfin-mobile/id1480192618' },
  { id: 'plex', name: 'Plex', androidUrl: 'https://play.google.com/store/apps/details?id=com.plexapp.android', iosUrl: 'https://apps.apple.com/app/plex/id383457673' },
] as const;

export type MemberAppId = typeof appDefinitions[number]['id'];

// Cached library totals for one app. Safe to show publicly: counts and
// sizes only, never the server address or credential used to fetch them.
export interface LibraryStats {
  totalBytes: number;
  itemCount: number;
  fetchedAt: string;
  // Sampled estimate (not a full scan): totalBytes is the sampled
  // average item size times itemCount, from sampleSize sized items.
  estimated?: boolean;
  sampleSize?: number;
  libraries?: { name: string; totalBytes: number; itemCount: number }[];
  error?: string;
  errorAt?: string;
}

export type MemberApp = { enabled: boolean; url: string; stats?: LibraryStats | null };
export type MemberAppsConfig = Record<MemberAppId, MemberApp> & {
  discordInviteUrl: string;
  // Admin card order (= scan priority); member-facing apps render in
  // this order too. Set on public payloads from the saved priority.
  order?: MemberAppId[];
};

// How often cached library stats rescan on their own. Manual refresh
// (Refresh stats / Sync now) always forces a scan regardless.
export const libraryRefreshIntervals = [
  { id: 'never', label: 'Never (manual only)' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
] as const;
export type LibraryRefreshInterval = typeof libraryRefreshIntervals[number]['id'];
export const defaultLibraryRefreshInterval: LibraryRefreshInterval = 'monthly';

export function normalizeLibraryRefreshInterval(value: unknown): LibraryRefreshInterval {
  return libraryRefreshIntervals.some(option => option.id === value)
    ? value as LibraryRefreshInterval
    : defaultLibraryRefreshInterval;
}

// How a library scan measures size. Estimate samples up to ~1,000 items
// spread across the library and extrapolates (fast, approximate); Exact
// pages through every item. Estimate is the default.
export const libraryScanModes = [
  { id: 'estimate', label: 'Estimate (fast)' },
  { id: 'exact', label: 'Exact' },
] as const;
export type LibraryScanMode = typeof libraryScanModes[number]['id'];
export const defaultLibraryScanMode: LibraryScanMode = 'estimate';

export function normalizeLibraryScanMode(value: unknown): LibraryScanMode {
  return libraryScanModes.some(option => option.id === value)
    ? value as LibraryScanMode
    : defaultLibraryScanMode;
}

// Admin-only view of one app's library connection. The credential itself
// never leaves the server; the admin UI only learns whether one is saved.
export interface MemberAppLibraryAdmin {
  serverUrl: string;
  hasCredential: boolean;
  stats: LibraryStats | null;
}
export type MemberAppLibraryAdminConfig = Record<MemberAppId, MemberAppLibraryAdmin> & {
  refreshInterval: LibraryRefreshInterval;
  scanMode: LibraryScanMode;
  scanPriority: MemberAppId[];
  scanStatus: LibraryScanStatus;
};

// Background library scan state, persisted server-side so the admin UI
// can show progress after a page reload. Summary mirrors the server's
// refresh summary; source is the winning (or targeted) app.
export interface LibraryScanStatus {
  state: 'idle' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  source: MemberAppId | null;
  only: MemberAppId | null;
  trigger: string | null;
  error: string | null;
  summary: {
    refreshed: MemberAppId[];
    skipped: MemberAppId[];
    failed: { id: MemberAppId; error: string }[];
    source: MemberAppId | null;
  } | null;
}

// Scan priority: stats come from the first connected source that answers,
// falling through to the next only when it is unavailable. Default is the
// app definition order (Emby, Jellyfin, Plex).
export const defaultLibraryScanPriority: MemberAppId[] = appDefinitions.map(app => app.id);

export function normalizeLibraryScanPriority(value: unknown): MemberAppId[] {
  const order: MemberAppId[] = [];
  if (Array.isArray(value))
    for (const id of value)
      if (appDefinitions.some(app => app.id === id) && !order.includes(id as MemberAppId))
        order.push(id as MemberAppId);
  for (const id of defaultLibraryScanPriority)
    if (!order.includes(id)) order.push(id);
  return order;
}

export function normalizeMemberApps(value?: Partial<MemberAppsConfig>): MemberAppsConfig {
  // Pick known fields explicitly so nothing extra (e.g. a credential
  // mistakenly stored here) can ride along into public payloads.
  const app = (entry?: MemberApp): MemberApp => ({
    enabled: Boolean(entry?.enabled),
    url: entry?.url || '',
    ...(entry?.stats ? { stats: entry.stats } : {}),
  });
  return {
    emby: app(value?.emby),
    jellyfin: app(value?.jellyfin),
    plex: { enabled: Boolean(value?.plex?.enabled), url: value?.plex?.url || '', ...(value?.plex?.stats ? { stats: value.plex.stats } : {}) },
    discordInviteUrl: value?.discordInviteUrl || '',
    ...(value?.order ? { order: normalizeLibraryScanPriority(value.order) } : {}),
  };
}

export function formatLibrarySize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 GB';
  const gb = bytes / 1e9;
  if (gb < 1000) return (gb >= 100 ? Math.round(gb) : Math.round(gb * 10) / 10).toLocaleString('en-CA') + ' GB';
  const tb = gb / 1000;
  return (tb >= 100 ? Math.round(tb) : Math.round(tb * 10) / 10).toLocaleString('en-CA') + ' TB';
}

export function libraryStatsLabel(stats?: LibraryStats | null): string {
  if (!stats || !(stats.totalBytes > 0)) return '';
  const titles = stats.itemCount > 0
    ? ' · ' + stats.itemCount.toLocaleString('en-CA') + (stats.itemCount === 1 ? ' title' : ' titles')
    : '';
  return (stats.estimated ? '≈ ' : '') + formatLibrarySize(stats.totalBytes) + titles;
}

// Member-facing label: just "Library", title count, and size — never
// which app the scan came from (admin keeps libraryStatsLabel above).
export function libraryStatsMemberLabel(stats?: LibraryStats | null): string {
  if (!stats || !(stats.totalBytes > 0)) return '';
  const titles = stats.itemCount > 0
    ? ' · ' + stats.itemCount.toLocaleString('en-CA') + (stats.itemCount === 1 ? ' title' : ' titles')
    : '';
  return 'Library' + titles + ' · ' + (stats.estimated ? '≈ ' : '') + formatLibrarySize(stats.totalBytes);
}
