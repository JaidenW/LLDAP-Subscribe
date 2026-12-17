export const brandIcons = [
  'aperture',
  'play',
  'film',
  'tv',
  'moon',
  'sparkles',
  'clapperboard',
  'popcorn',
  'rocket',
  'crown',
  'gem',
  'zap',
  'star',
  'heart',
  'ghost',
  'cat',
  'radio',
  'music',
  'gamepad',
  'none',
] as const;
export type BrandIcon = (typeof brandIcons)[number];
export interface BrandColors {
  accent: string;
  accentBright: string;
  accentSoft: string;
  background: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  muted: string;
  border: string;
  borderStrong: string;
}
export const defaultColors: BrandColors = {
  accent: '#8000ff',
  accentBright: '#a555ff',
  accentSoft: '#2a1745',
  background: '#0d0a12',
  surface: '#17121f',
  surfaceAlt: '#1f1729',
  text: '#f6f2fa',
  muted: '#c0b3c9',
  border: '#3a2d4d',
  borderStrong: '#55406e',
};
export const colorPresets: { name: string; colors: BrandColors }[] = [
  { name: 'Default purple', colors: defaultColors },
  { name: 'Midnight blue', colors: { accent: '#2563eb', accentBright: '#60a5fa', accentSoft: '#172554', background: '#070d1a', surface: '#0e1729', surfaceAlt: '#16233c', text: '#eef4ff', muted: '#a9bcd8', border: '#24365c', borderStrong: '#37548c' } },
  { name: 'Emerald night', colors: { accent: '#059669', accentBright: '#34d399', accentSoft: '#052e22', background: '#06110d', surface: '#0c1d16', surfaceAlt: '#122a20', text: '#ecfdf5', muted: '#a7c9b8', border: '#1e4232', borderStrong: '#2f6b4a' } },
  { name: 'Crimson', colors: { accent: '#e11d48', accentBright: '#fb7185', accentSoft: '#3d1024', background: '#140709', surface: '#211016', surfaceAlt: '#2e171f', text: '#fff1f2', muted: '#d8a7b0', border: '#4c2831', borderStrong: '#7a3a48' } },
  { name: 'Amber noir', colors: { accent: '#d97706', accentBright: '#fbbf24', accentSoft: '#2e1f05', background: '#120d06', surface: '#1e170d', surfaceAlt: '#2a2013', text: '#fffbeb', muted: '#d6c29a', border: '#4a3820', borderStrong: '#7a5a2a' } },
  { name: 'Slate mono', colors: { accent: '#64748b', accentBright: '#cbd5e1', accentSoft: '#1e293b', background: '#0b0f14', surface: '#141a21', surfaceAlt: '#1d242e', text: '#f1f5f9', muted: '#a8b3c0', border: '#2c3642', borderStrong: '#475569' } },
  { name: 'Teal abyss', colors: { accent: '#0d9488', accentBright: '#2dd4bf', accentSoft: '#042f2e', background: '#04100f', surface: '#0a1d1c', surfaceAlt: '#102a28', text: '#ecfdf9', muted: '#9fc6c0', border: '#1e4541', borderStrong: '#2f6b64' } },
  { name: 'Rose gold', colors: { accent: '#e07856', accentBright: '#f4a988', accentSoft: '#3a1d16', background: '#130b09', surface: '#201310', surfaceAlt: '#2c1b16', text: '#fff5f0', muted: '#d8b3a6', border: '#4e2e24', borderStrong: '#7d4a38' } },
];
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value);
}
export function normalizeColors(colors?: Partial<BrandColors> | null): BrandColors {
  const out = { ...defaultColors };
  if (colors) for (const key of Object.keys(defaultColors) as (keyof BrandColors)[]) {
    const v = colors[key];
    if (isHexColor(v)) {
      // Expand #rgb/#rgba, lowercase, and collapse a fully opaque alpha.
      let hex = v.slice(1).toLowerCase();
      if (hex.length <= 4) hex = [...hex].map((c) => c + c).join('');
      out[key] = '#' + (hex.length === 8 && hex.endsWith('ff') ? hex.slice(0, 6) : hex);
    }
  }
  return out;
}
// Basic mode: derive a full dark scheme from one accent colour. Neutrals
// are tinted with the accent hue (slightly shifted, as in the default
// purple theme) at fixed lightness steps, so text stays readable on the
// background/surfaces for any accent. Saturation scales down for muted
// accents so greys stay grey. deriveColors('#8000ff') lands within a few
// hex steps of defaultColors on every field.
function hexToHsl(hex: string): [number, number, number] {
  const n = normalizeColors({ accent: hex }).accent;
  const r = parseInt(n.slice(1, 3), 16) / 255;
  const g = parseInt(n.slice(3, 5), 16) / 255;
  const b = parseInt(n.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}
function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.min(1, Math.max(0, s));
  const light = Math.min(1, Math.max(0, l));
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
    : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const part = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return '#' + part(r) + part(g) + part(b);
}
export function deriveColors(accent: string): BrandColors {
  if (!isHexColor(accent)) return { ...defaultColors };
  const [h, s, l] = hexToHsl(accent);
  const tint = Math.min(1, s / 0.5);
  const neutral = h - 6;
  return {
    accent: normalizeColors({ accent }).accent,
    accentBright: hslToHex(h - 2, Math.min(1, s * (s < 0.3 ? 1.4 : 1)), Math.min(0.85, Math.max(0.65, l + 0.17))),
    accentSoft: hslToHex(h - 5, 0.5 * tint, 0.18),
    background: hslToHex(neutral, 0.29 * tint, 0.055),
    surface: hslToHex(neutral, 0.27 * tint, 0.096),
    surfaceAlt: hslToHex(neutral, 0.28 * tint, 0.125),
    text: hslToHex(neutral, 0.44 * tint, 0.965),
    muted: hslToHex(neutral, 0.17 * tint, 0.745),
    border: hslToHex(neutral, 0.26 * tint, 0.239),
    borderStrong: hslToHex(neutral, 0.26 * tint, 0.341),
  };
}
export function colorVariables(colors?: Partial<BrandColors> | null): Record<string, string> {
  const c = normalizeColors(colors);
  return {
    '--brand-accent': c.accent, '--brand-accent-bright': c.accentBright, '--brand-accent-soft': c.accentSoft,
    '--brand-background': c.background, '--brand-surface': c.surface, '--brand-surface-alt': c.surfaceAlt,
    '--brand-text': c.text, '--brand-muted': c.muted, '--brand-border': c.border, '--brand-border-strong': c.borderStrong,
  };
}
export interface Branding {
  name: string;
  mode: 'text' | 'image';
  icon: BrandIcon;
  logo: string;
  // Legacy: derived from bannerLogo presence (image overrides text);
  // kept so older saved settings and payloads still validate.
  bannerMode: 'text' | 'image';
  bannerText: string;
  bannerLogo: string;
  // Alt text for the banner image; '' falls back to bannerText.
  bannerAlt: string;
  // Custom uploaded hero media format (image or video), '' = default video.
  heroMedia: '' | 'png' | 'jpeg' | 'webp' | 'mp4' | 'webm';
  tagline: string;
  favicon: string;
  embedTitle: string;
  embedDescription: string;
  colors: BrandColors;
  // Which colour-scheme editor to show; the saved scheme is always the
  // full 10 colours either way.
  colorMode: 'basic' | 'advanced';
}
export const defaultBranding: Branding = {
  name: 'LLDAP-Subscribe',
  mode: 'text',
  icon: 'aperture',
  logo: '',
  bannerMode: 'text',
  bannerText: 'LLDAP-Subscribe',
  bannerLogo: '',
  bannerAlt: '',
  heroMedia: '',
  tagline: 'Membership',
  favicon: '',
  embedTitle: '',
  embedDescription: '',
  colors: defaultColors,
  colorMode: 'basic',
};

export function shareText(branding?: Partial<Branding>) {
  const name = branding?.name || defaultBranding.name;
  return {
    title: branding?.embedTitle?.trim() || name + ' — Membership',
    description: branding?.embedDescription?.trim() || 'Choose your billing cycle and manage your ' + name + ' membership.',
  };
}
