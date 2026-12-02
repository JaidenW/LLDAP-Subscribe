import { defaultBranding } from '../src/branding.ts';

export function validateBranding(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return 'Invalid branding settings.';
  const b = value as Record<string, unknown>;
  if (Object.keys(b).some((key) => !(key in defaultBranding)))
    return 'Unknown branding setting.';
  for (const [key, max] of [
    ['name', 80],
    ['bannerText', 120],
    ['tagline', 200],
    ['embedTitle', 100],
    ['embedDescription', 300],
  ] as const)
    if (
      key in b &&
      (typeof b[key] !== 'string' ||
        b[key].length > max ||
        (['name', 'bannerText'].includes(key) && !b[key].trim()))
    )
      return 'Check the branding text lengths.';
  for (const key of ['mode', 'bannerMode'])
    if (key in b && !['text', 'image'].includes(String(b[key])))
      return 'Choose text or image mode.';
  if (
    'icon' in b &&
    !['aperture', 'play', 'film', 'tv', 'moon', 'sparkles', 'none'].includes(
      String(b.icon),
    )
  )
    return 'Choose an available brand icon.';
  for (const key of ['logo', 'bannerLogo', 'favicon']) {
    const data = b[key];
    if (data === undefined || data === '') continue;
    if (typeof data !== 'string' || data.length > 2800000)
      return 'Brand images must be up to 2 MB each.';
    const match =
      /^data:image\/(png|jpeg|webp|x-icon|vnd.microsoft.icon);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
        data,
      );
    if (!match) return 'Upload a PNG, JPEG, WebP or ICO image.';
    const bytes = Buffer.from(match[2], 'base64');
    const valid =
      match[1] === 'png'
        ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : match[1] === 'jpeg'
          ? bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
          : match[1] === 'webp'
            ? bytes.toString('ascii', 0, 4) === 'RIFF' &&
              bytes.toString('ascii', 8, 12) === 'WEBP'
            : bytes.subarray(0, 4).toString('hex') === '00000100';
    if (!valid) return 'The uploaded image format could not be confirmed.';
  }
  return '';
}
