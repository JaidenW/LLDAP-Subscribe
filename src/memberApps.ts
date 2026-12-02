export const appDefinitions = [
  { id: 'emby', name: 'Emby', androidUrl: 'https://play.google.com/store/apps/details?id=com.mb.android', iosUrl: 'https://apps.apple.com/app/emby/id992180193' },
  { id: 'jellyfin', name: 'Jellyfin', androidUrl: 'https://play.google.com/store/apps/details?id=org.jellyfin.mobile', iosUrl: 'https://apps.apple.com/app/jellyfin-mobile/id1480192618' },
  { id: 'plex', name: 'Plex', androidUrl: 'https://play.google.com/store/apps/details?id=com.plexapp.android', iosUrl: 'https://apps.apple.com/app/plex/id383457673' },
] as const;

export type MemberAppId = typeof appDefinitions[number]['id'];
export type MemberApp = { enabled: boolean; url: string; setupUrl?: string };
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
