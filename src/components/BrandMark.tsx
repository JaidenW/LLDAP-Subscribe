import { Aperture, Play, Film, Tv, Moon, Sparkles, Clapperboard, Popcorn, Rocket, Crown, Gem, Zap, Star, Heart, Ghost, Cat, Radio, Music, Gamepad } from 'lucide-react';
import { defaultBranding, type Branding } from '../branding';

const icons = {
  aperture: Aperture,
  play: Play,
  film: Film,
  tv: Tv,
  moon: Moon,
  sparkles: Sparkles,
  clapperboard: Clapperboard,
  popcorn: Popcorn,
  rocket: Rocket,
  crown: Crown,
  gem: Gem,
  zap: Zap,
  star: Star,
  heart: Heart,
  ghost: Ghost,
  cat: Cat,
  radio: Radio,
  music: Music,
  gamepad: Gamepad,
};
export function BrandIcon({ icon }: { icon: Branding['icon'] }) {
  if (icon === 'none') return <span className="brand-icon-none" aria-hidden="true">—</span>;
  const Icon = icons[icon];
  return <Icon aria-hidden="true" />;
}
export function BrandMark({
  branding = defaultBranding,
}: {
  branding?: Branding;
}) {
  const Icon = branding.icon === 'none' ? null : icons[branding.icon];
  // Legacy mode is derived: an uploaded logo overrides glyph + name.
  return branding.logo ? (
    <img className="brand-image" src={branding.logo} alt={branding.name} />
  ) : (
    <>
      {Icon && <Icon aria-hidden="true" />}
      <span>{branding.name}</span>
    </>
  );
}
