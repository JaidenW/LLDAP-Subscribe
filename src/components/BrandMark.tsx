import { Aperture, Play, Film, Tv, Moon, Sparkles } from 'lucide-react';
import { defaultBranding, type Branding } from '../branding';

const icons = {
  aperture: Aperture,
  play: Play,
  film: Film,
  tv: Tv,
  moon: Moon,
  sparkles: Sparkles,
};
export function BrandMark({
  branding = defaultBranding,
}: {
  branding?: Branding;
}) {
  const Icon = branding.icon === 'none' ? null : icons[branding.icon];
  return branding.mode === 'image' && branding.logo ? (
    <img className="brand-image" src={branding.logo} alt={branding.name} />
  ) : (
    <>
      {Icon && <Icon aria-hidden="true" />}
      <span>{branding.name}</span>
    </>
  );
}
