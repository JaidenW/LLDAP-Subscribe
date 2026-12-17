import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './storage.ts';

/**
 * Custom hero media: one uploaded file in the data dir, image or video.
 * The format is detected from magic bytes; the landing renders an <img>
 * for images and an autoplaying muted looping <video> for videos.
 * Clearing it returns to the default /dusk.mp4.
 */
export const HERO_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const HERO_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export type HeroMediaFormat = 'png' | 'jpeg' | 'webp' | 'mp4' | 'webm';
export const HERO_MEDIA_FORMATS: HeroMediaFormat[] = [
  'png',
  'jpeg',
  'webp',
  'mp4',
  'webm',
];
export const heroMediaIsVideo = (format: string) =>
  format === 'mp4' || format === 'webm';
export const heroMediaContentType = (format: HeroMediaFormat) =>
  ({
    png: 'image/png',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    mp4: 'video/mp4',
    webm: 'video/webm',
  })[format];

export function heroMediaPath(format: HeroMediaFormat) {
  return path.join(DATA_DIR, 'hero-media.' + format);
}

/** Confirm the format from magic bytes, not the claimed type. */
export function heroMediaFormat(bytes: Buffer): HeroMediaFormat | '' {
  if (bytes.length < 12) return '';
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
    return 'png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpeg';
  if (
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'webp';
  // WebM/Matroska EBML header.
  if (bytes.subarray(0, 4).toString('hex') === '1a45dfa3') return 'webm';
  // MP4-family: size + 'ftyp' box at offset 4.
  if (bytes.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  return '';
}

export function saveHeroMedia(bytes: Buffer): HeroMediaFormat {
  const format = heroMediaFormat(bytes);
  if (!format)
    throw Error('Upload a PNG, JPEG or WebP image, or an MP4 or WebM video.');
  const max = heroMediaIsVideo(format)
    ? HERO_VIDEO_MAX_BYTES
    : HERO_IMAGE_MAX_BYTES;
  if (bytes.length > max)
    throw Error(
      heroMediaIsVideo(format)
        ? 'Hero videos must be up to 25 MB.'
        : 'Hero images must be up to 5 MB.',
    );
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const target = heroMediaPath(format);
  fs.writeFileSync(target + '.tmp', bytes, { mode: 0o600 });
  fs.renameSync(target + '.tmp', target);
  for (const other of HERO_MEDIA_FORMATS)
    if (other !== format && fs.existsSync(heroMediaPath(other)))
      fs.unlinkSync(heroMediaPath(other));
  return format;
}

export function removeHeroMedia() {
  for (const format of HERO_MEDIA_FORMATS) {
    const file = heroMediaPath(format);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}
