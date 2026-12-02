import { createHash } from 'node:crypto';
import sharp from 'sharp';
import decodeIco from 'decode-ico';
import { defaultBranding, shareText, type Branding } from '../src/branding.ts';

const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
type ShareImage = { bytes: Buffer; version: string; width: number; height: number };
const cache = new Map<string, { source: string; image: Promise<ShareImage | null> }>();

export function shareImage(branding: Partial<Branding> | undefined, kind: 'logo' | 'icon') {
  const source = kind === 'icon' ? branding?.favicon || ''
    : branding?.mode === 'image' && branding.logo ? branding.logo
    : branding?.bannerMode === 'image' ? branding.bannerLogo || '' : '';
  if (!source) return Promise.resolve(null);
  if (cache.get(kind)?.source === source) return cache.get(kind)!.image;
  const image = (async () => {
    try {
      const match = /^data:image\/(png|jpeg|webp|x-icon|vnd.microsoft.icon);base64,([A-Za-z0-9+/]+={0,2})$/.exec(source);
      if (!match || source.length > 2800000) return null;
      const input = Buffer.from(match[2], 'base64');
      const options = { limitInputPixels: 16000000 };
      let pipeline;
      if (match[1].includes('icon')) {
        const icon = decodeIco(input).sort((a, b) => b.width * b.height - a.width * a.height)[0];
        pipeline = icon.type === 'png' ? sharp(Buffer.from(icon.data), options)
          : sharp(Buffer.from(icon.data), { ...options, raw: { width: icon.width, height: icon.height, channels: 4 } });
      } else pipeline = sharp(input, options);
      const width = kind === 'icon' ? 64 : 480, height = kind === 'icon' ? 64 : 160;
      // A fixed, shallow canvas keeps the whole logo visible without a tall embed.
      const scaled = await pipeline.autoOrient().resize(width - 16, height - 16, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
      const bytes = await sharp({ create: { width, height, channels: 4, background: transparent } })
        .composite([{ input: scaled, gravity: 'centre' }]).png().toBuffer();
      return { bytes, width, height, version: createHash('sha256').update(bytes).digest('hex').slice(0, 16) };
    } catch { return null; } // A damaged legacy upload must not prevent the page from loading.
  })();
  cache.set(kind, { source, image });
  return image;
}

export function websiteUrl(fallback: string) {
  for (const value of [process.env.APP_URL, fallback]) {
    try {
      const url = new URL(value || '');
      if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password)
        return url.origin + '/';
    } catch { /* Try the request origin when APP_URL is not configured yet. */ }
  }
  return 'http://localhost:3000/';
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const markdownText = (value: string) => value.replace(/[\\`*_{}\[\]()<>#+.!|~-]/g, '\\$&').replace(/@/g, '@\u200b');

export async function renderShareHead(html: string, branding: Partial<Branding> | undefined, origin: string) {
  const { title, description } = shareText(branding);
  const name = branding?.name || defaultBranding.name;
  const url = websiteUrl(origin);
  const [logo, icon] = await Promise.all([shareImage(branding, 'logo'), shareImage(branding, 'icon')]);
  const imageUrl = (kind: string, image: ShareImage) => new URL('api/branding/share/' + kind + '.png?v=' + image.version, url).href;
  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<meta property="og:type" content="rich">`,
    `<meta property="og:site_name" content="${escapeHtml(name)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    '<meta name="twitter:card" content="summary">',
  ];
  if (icon) tags.push(`<link rel="icon" type="image/png" href="${escapeHtml(imageUrl('icon', icon))}">`);
  const fallback = logo || icon;
  if (fallback) tags.push(
    `<meta property="og:image" content="${escapeHtml(imageUrl(logo ? 'logo' : 'icon', fallback))}">`,
    '<meta property="og:image:type" content="image/png">',
    `<meta property="og:image:width" content="${fallback.width}">`,
    `<meta property="og:image:height" content="${fallback.height}">`,
    `<meta property="og:image:alt" content="${escapeHtml(name + ' logo')}">`,
  );
  const heading = { type: 10, content: '### ' + markdownText(title) + '\n' + markdownText(description) };
  const components: object[] = [icon ? {
    type: 9, components: [heading], accessory: { type: 11, media: { url: imageUrl('icon', icon) }, description: name + ' icon' },
  } : heading];
  if (logo) components.push({ type: 12, items: [{ media: { url: imageUrl('logo', logo) }, description: name + ' logo' }] });
  components.push({ type: 1, components: [{ type: 2, style: 5, label: 'Visit website', url }] });
  const payload = JSON.stringify({ component: { type: 17, accent_color: 0x8000ff, components } })
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  // Discord limits the inline payload to 3,000 bytes. Standard OG tags always remain available.
  if (Buffer.byteLength(payload) <= 3000)
    tags.push(`<script id="discord:component-embed" type="application/json">${payload}</script>`);
  return html.replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name=["']description["'][^>]*>/i, '')
    .replace('</head>', tags.join('\n') + '\n</head>');
}
