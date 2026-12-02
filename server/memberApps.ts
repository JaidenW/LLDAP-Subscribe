import { appDefinitions, normalizeMemberApps, type MemberAppsConfig } from '../src/memberApps.ts';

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
  const allowed = [...appDefinitions.map(app => app.id), 'discordInviteUrl'];
  if (Object.keys(value).some(key => !allowed.includes(key)))
    throw Error('Unknown member app setting.');
  const next = normalizeMemberApps(current);
  for (const { id, name } of appDefinitions) {
    if (!(id in value)) continue;
    const entry = value[id];
    if (!isObject(entry) || Object.keys(entry).some(key => !['enabled', 'url', ...(id === 'plex' ? [] : ['setupUrl'])].includes(key)))
      throw Error('Invalid ' + name + ' settings.');
    if ('enabled' in entry) {
      if (typeof entry.enabled !== 'boolean') throw Error('Choose whether to enable ' + name + '.');
      next[id].enabled = entry.enabled;
    }
    if ('url' in entry) next[id].url = link(entry.url, name + ' link');
    if ('setupUrl' in entry) next[id].setupUrl = link(entry.setupUrl, name + ' mobile server address');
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

export function publicMemberApps(value?: MemberAppsConfig): MemberAppsConfig | null {
  const config = normalizeMemberApps(value);
  if (!appDefinitions.some(({ id }) => config[id].enabled)) return null;
  for (const { id } of appDefinitions)
    if (!config[id].enabled) {
      config[id].url = '';
      if (config[id].setupUrl !== undefined) config[id].setupUrl = '';
    }
  return config;
}
