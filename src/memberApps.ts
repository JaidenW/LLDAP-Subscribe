export const appDefinitions = [
  { id: 'emby', name: 'Emby' },
  { id: 'jellyfin', name: 'Jellyfin' },
  { id: 'plex', name: 'Plex' },
] as const;

export type MemberAppId = typeof appDefinitions[number]['id'];
export type MemberApp = { enabled: boolean; url: string };
export type MemberAppsConfig = Record<MemberAppId, MemberApp> & {
  discordInviteUrl: string;
};

export function normalizeMemberApps(value?: Partial<MemberAppsConfig>): MemberAppsConfig {
  return {
    emby: { enabled: false, url: '', ...value?.emby },
    jellyfin: { enabled: false, url: '', ...value?.jellyfin },
    plex: { enabled: false, url: '', ...value?.plex },
    discordInviteUrl: value?.discordInviteUrl || '',
  };
}
