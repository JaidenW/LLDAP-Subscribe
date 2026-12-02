export type BrandIcon =
  | 'aperture'
  | 'play'
  | 'film'
  | 'tv'
  | 'moon'
  | 'sparkles'
  | 'none';
export interface Branding {
  name: string;
  mode: 'text' | 'image';
  icon: BrandIcon;
  logo: string;
  bannerMode: 'text' | 'image';
  bannerText: string;
  bannerLogo: string;
  tagline: string;
  favicon: string;
  embedTitle: string;
  embedDescription: string;
}
export const defaultBranding: Branding = {
  name: 'LLDAP-Subscribe',
  mode: 'text',
  icon: 'aperture',
  logo: '',
  bannerMode: 'text',
  bannerText: 'LLDAP-Subscribe',
  bannerLogo: '',
  tagline: 'Membership',
  favicon: '',
  embedTitle: '',
  embedDescription: '',
};

export function shareText(branding?: Partial<Branding>) {
  const name = branding?.name || defaultBranding.name;
  return {
    title: branding?.embedTitle?.trim() || name + ' — Membership',
    description: branding?.embedDescription?.trim() || 'Choose your billing cycle and manage your ' + name + ' membership.',
  };
}
