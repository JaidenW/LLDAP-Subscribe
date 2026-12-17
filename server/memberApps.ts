import { appDefinitions, libraryRefreshIntervals, libraryScanModes, normalizeLibraryRefreshInterval, normalizeLibraryScanMode, normalizeLibraryScanPriority, normalizeMemberApps, type LibraryStats, type MemberAppId, type MemberAppLibraryAdminConfig, type MemberAppsConfig } from '../src/memberApps.ts';
import { currentLibraryScanStatus, type MemberAppLibrarySettings } from './libraryStats.ts';

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function link(value: unknown, label: string) {
  if (typeof value !== 'string' || value.length > 2048)
    throw Error('Enter a valid ' + label + '.');
  const text = value.trim();
  if (!text) return '';
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw Error();
  } catch { throw Error(label + ' must be a full HTTP or HTTPS address without embedded credentials.'); }
  return text;
}

export function parseMemberApps(value: unknown, current?: MemberAppsConfig): MemberAppsConfig {
  if (!isObject(value)) throw Error('Invalid member app settings.');
  const allowed = [...appDefinitions.map(app => app.id), 'discordInviteUrl', 'order'];
  if (Object.keys(value).some(key => !allowed.includes(key)))
    throw Error('Unknown member app setting.');
  const next = normalizeMemberApps(current);
  // Order lives in scanPriority, not memberApps; ignore any submitted copy.
  delete next.order;
  for (const { id, name } of appDefinitions) {
    if (!(id in value)) continue;
    const entry = value[id];
    if (!isObject(entry) || Object.keys(entry).some(key => !['enabled', 'url', 'setupUrl', 'stats'].includes(key)))
      throw Error('Invalid ' + name + ' settings.');
    if ('enabled' in entry) {
      if (typeof entry.enabled !== 'boolean') throw Error('Choose whether to enable ' + name + '.');
      next[id].enabled = entry.enabled;
    }
    if ('url' in entry) next[id].url = link(entry.url, name + ' link');
    // Legacy mobile server address (setupUrl) and read-only stats:
    // accepted from old clients / the settings GET, ignored.
  }
  if ('discordInviteUrl' in value)
    next.discordInviteUrl = link(value.discordInviteUrl, 'Discord invite or support link');
  for (const { id, name } of appDefinitions)
    if (id !== 'plex' && next[id].enabled && !next[id].url)
      throw Error('Add the ' + name + ' link before enabling it.');
  if (next.plex.enabled && !next.discordInviteUrl)
    throw Error('Add a Discord invite or support link in the Discord tab for Plex invitations.');
  return next;
}

// Parse the admin library-connection settings. Credentials are write-only:
// a blank credential keeps the saved one, clearCredential removes it.
export function parseMemberAppLibrary(
  value: unknown,
  current?: MemberAppLibrarySettings,
): MemberAppLibrarySettings {
  if (!isObject(value)) throw Error('Invalid library settings.');
  const ids = appDefinitions.map(app => app.id) as string[];
  // scanStatus is read-only admin-view state (adminMemberAppLibrary):
  // accepted and ignored so re-posting the settings GET round-trips.
  if (Object.keys(value).some(key => !ids.includes(key) && !['refreshInterval', 'scanMode', 'scanPriority', 'scanStatus'].includes(key)))
    throw Error('Unknown library setting.');
  const next: MemberAppLibrarySettings = { ...current };
  if ('refreshInterval' in value) {
    if (!libraryRefreshIntervals.some(option => option.id === value.refreshInterval))
      throw Error('Choose how often library stats refresh automatically.');
    next.refreshInterval = normalizeLibraryRefreshInterval(value.refreshInterval);
  }
  if ('scanMode' in value) {
    if (!libraryScanModes.some(option => option.id === value.scanMode))
      throw Error('Choose how library stats are scanned.');
    next.scanMode = normalizeLibraryScanMode(value.scanMode);
  }
  if ('scanPriority' in value) {
    if (!Array.isArray(value.scanPriority)
      || value.scanPriority.some(id => !ids.includes(id as string)))
      throw Error('Choose the library stats scan priority.');
    const priority = normalizeLibraryScanPriority(value.scanPriority);
    // A new primary takes over display at the next scan; until then the
    // highest-priority source with totals shows.
    if (JSON.stringify(priority) !== JSON.stringify(normalizeLibraryScanPriority(current?.scanPriority)))
      next.statsSource = null;
    next.scanPriority = priority;
  }
  for (const { id, name } of appDefinitions) {
    if (!(id in value)) continue;
    const entry = value[id];
    // hasCredential/stats are read-only admin-view fields: ignore them;
    // the stored credential and stats are never taken from the client.
    if (!isObject(entry) || Object.keys(entry).some(key => !['serverUrl', 'credential', 'clearCredential', 'hasCredential', 'stats'].includes(key)))
      throw Error('Invalid ' + name + ' library settings.');
    const existing = next[id] || { serverUrl: '', credential: '' };
    const updated = { ...existing };
    if ('serverUrl' in entry)
      updated.serverUrl = link(entry.serverUrl, name + ' internal server address');
    if ('clearCredential' in entry) {
      if (typeof entry.clearCredential !== 'boolean')
        throw Error('Invalid ' + name + ' library settings.');
      if (entry.clearCredential) updated.credential = '';
    }
    if ('credential' in entry) {
      if (typeof entry.credential !== 'string' || entry.credential.length > 512)
        throw Error('Enter a valid ' + name + ' API key or token.');
      // Blank means keep the saved credential (it is never sent back).
      if (entry.credential.trim()) updated.credential = entry.credential.trim();
    }
    // A new address or credential invalidates totals from the old server.
    if (updated.serverUrl !== existing.serverUrl || updated.credential !== existing.credential)
      updated.stats = null;
    next[id] = updated;
  }
  return next;
}

// Admin view: server address and cached stats, credential as a flag only.
export function adminMemberAppLibrary(
  value?: MemberAppLibrarySettings,
): MemberAppLibraryAdminConfig {
  const result = {
    refreshInterval: normalizeLibraryRefreshInterval(value?.refreshInterval),
    scanMode: normalizeLibraryScanMode(value?.scanMode),
    scanPriority: normalizeLibraryScanPriority(value?.scanPriority),
    // Live background scan if one is running, else the persisted last
    // result (a stale running flag from a restart reads as interrupted).
    scanStatus: currentLibraryScanStatus(value),
  } as MemberAppLibraryAdminConfig;
  for (const { id } of appDefinitions) {
    const config = value?.[id];
    result[id] = {
      serverUrl: config?.serverUrl || '',
      hasCredential: Boolean(config?.credential),
      stats: config?.stats || null,
    };
  }
  return result;
}

function publicStats(stats?: LibraryStats | null): LibraryStats | null {
  // Only after a completed sync: no fetchedAt, no public size at all.
  if (!stats || !(stats.totalBytes > 0) || !stats.fetchedAt || Number.isNaN(Date.parse(stats.fetchedAt)))
    return null;
  // Totals only in public/member payloads; per-library detail and scan
  // errors stay in the admin panel.
  return {
    totalBytes: stats.totalBytes, itemCount: stats.itemCount, fetchedAt: stats.fetchedAt,
    ...(stats.estimated ? { estimated: true, sampleSize: stats.sampleSize } : {}),
  };
}

// The source whose totals are displayed: the last winning scan, or the
// highest-priority enabled source with synced totals before any win is
// recorded. Only this source's stats are shown, labelled by app name.
export function libraryStatsSource(
  value?: MemberAppsConfig,
  library?: MemberAppLibrarySettings,
): MemberAppId | null {
  const config = normalizeMemberApps(value);
  const usable = (id: MemberAppId) => config[id].enabled && publicStats(library?.[id]?.stats);
  if (library?.statsSource && usable(library.statsSource)) return library.statsSource;
  return normalizeLibraryScanPriority(library?.scanPriority).find(usable) || null;
}

export function publicMemberApps(
  value?: MemberAppsConfig,
  library?: MemberAppLibrarySettings,
): MemberAppsConfig | null {
  const config = normalizeMemberApps(value);
  if (!appDefinitions.some(({ id }) => config[id].enabled)) return null;
  const source = libraryStatsSource(value, library);
  // Member-facing order matches the admin card order / scan priority.
  config.order = normalizeLibraryScanPriority(library?.scanPriority);
  for (const { id } of appDefinitions) {
    if (!config[id].enabled) {
      config[id].url = '';
      delete config[id].stats;
    } else {
      config[id].stats = id === source ? publicStats(library?.[id]?.stats) : null;
    }
  }
  return config;
}

// Homepage-safe stats: the winning source only (scan priority with
// fallback), app name and totals, no links or credentials. Sources often
// mirror one library, so totals are never summed across them.
export function publicLibraryStats(
  value?: MemberAppsConfig,
  library?: MemberAppLibrarySettings,
): { id: string; name: string; totalBytes: number; itemCount: number; estimated?: boolean }[] {
  const source = libraryStatsSource(value, library);
  if (!source) return [];
  const stats = publicStats(library?.[source]?.stats);
  const name = appDefinitions.find(app => app.id === source)?.name || source;
  return stats ? [{
    id: source, name, totalBytes: stats.totalBytes, itemCount: stats.itemCount,
    ...(stats.estimated ? { estimated: true } : {}),
  }] : [];
}
