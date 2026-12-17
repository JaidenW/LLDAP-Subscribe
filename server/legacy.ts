import { storage } from './storage.ts';
import { lldapService } from './lldap.ts';
export function roleConfigSafe() {
  const config = storage.getSettings().discord;
  const legacy = [
    process.env.LEGACY_SUBSCRIBER_ROLE_ID,
    process.env.LEGACY_LIFETIME_ROLE_ID,
  ].filter(Boolean);
  return !legacy.some(
    (id) => id === config.subscriberRoleId || id === config.lifetimeRoleId,
  );
}
export async function guildRolesFor(id: string): Promise<string[]> {
  const config = storage.getSettings().discord;
  if (!config.enabled || !config.guildId || !config.botToken)
    throw Error('Discord is unavailable.');
  const r = await fetch(
    'https://discord.com/api/v10/guilds/' + config.guildId.trim() + '/members/' + id,
    {
      headers: { Authorization: 'Bot ' + config.botToken.trim() },
      signal: AbortSignal.timeout(6000),
    },
  );
  if (r.status === 404) return [];
  if (!r.ok) {
    const guidance = r.status === 401
      ? 'An administrator must check the saved Discord bot token.'
      : r.status === 403
        ? 'An administrator must check the server ID and ensure the saved bot is installed in that server.'
        : r.status === 429
          ? 'Discord is rate limiting requests. Wait before retrying.'
          : 'Retry shortly or ask an administrator to check the Discord configuration.';
    throw Error(`Discord membership lookup failed (HTTP ${r.status}). ${guidance}`);
  }
  const { roles } = await r.json();
  if (!Array.isArray(roles) || !roles.every((v) => typeof v === 'string'))
    throw Error('Invalid guild member response.');
  return roles;
}
export function rankFromRoles(roles: string[]) {
  if (
    !roleConfigSafe() ||
    !(
      process.env.LEGACY_SUBSCRIBER_ROLE_ID ||
      process.env.LEGACY_LIFETIME_ROLE_ID
    )
  )
    throw Error('Check legacy Discord role configuration.');
  return process.env.LEGACY_LIFETIME_ROLE_ID &&
    roles.includes(process.env.LEGACY_LIFETIME_ROLE_ID)
    ? 'lifetime'
    : process.env.LEGACY_SUBSCRIBER_ROLE_ID &&
        roles.includes(process.env.LEGACY_SUBSCRIBER_ROLE_ID)
      ? 'active'
      : null;
}
export async function legacyRank(id: string) {
  return rankFromRoles(await guildRolesFor(id));
}
export async function checkOwner(id: string, username?: string) {
  const rows = await lldapService.findMembers('discordid', id);
  if (
    rows.some((r) => r.id.toLowerCase() !== username?.toLowerCase()) ||
    storage
      .getUsers()
      .some(
        (u) =>
          (u.upgradeDiscordId === id ||
            u.legacyDiscordId === id ||
            (u.discordVerified && u.discordId === id)) &&
          u.username.toLowerCase() !== username?.toLowerCase(),
      )
  )
    throw Error(
      'This Discord identity already has an account. Sign in with its directory credentials.',
    );
}
