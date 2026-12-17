import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tsImport } from 'tsx/esm/api';
import { renderShareHead, shareImage, websiteUrl } from '../server/sharePreview.ts';
import { validateBranding } from '../server/branding.ts';

const template = readFileSync('index.html', 'utf8');
const dataUrl = bytes => 'data:image/png;base64,' + bytes.toString('base64');
const payload = html => JSON.parse(/<script id="discord:component-embed" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1]);

test('server-rendered rich previews expose branding, safe metadata, public images and a website button', async () => {
  const bytes = await sharp({create:{width:900,height:180,channels:4,background:'#ff8800'}}).png().toBuffer();
  const branding = {name:'Test & Friends', mode:'image', logo:dataUrl(bytes), favicon:dataUrl(bytes), embedTitle:'Membership <script> & access', embedDescription:'Join the community.\nFind your plan.'};
  const html = await renderShareHead(template, branding, 'https://members.example.test/account?ticket=private');
  assert.equal((html.match(/<title>/g) || []).length, 1);
  assert.equal((html.match(/name="description"/g) || []).length, 1);
  assert.match(html, /Membership &lt;script&gt; &amp; access/);
  assert.match(html, /property="og:type" content="rich"/);
  assert.match(html, /property="og:url" content="https:\/\/members.example.test\/"/);
  assert.match(html, /<link rel="icon" type="image\/png"/);
  assert.doesNotMatch(html, /private|data:image/);
  const embed = payload(html).component;
  assert.equal(embed.type, 17);
  const [section, gallery, row] = embed.components;
  assert.equal(section.accessory.type, 11);
  assert.match(section.accessory.media.url, /\/api\/branding\/share\/icon.png\?v=[a-f0-9]+$/);
  assert.equal(gallery.type, 12);
  assert.equal(gallery.items.length, 1);
  assert.match(gallery.items[0].media.url, /\/api\/branding\/share\/logo.png\?v=/);
  assert.deepEqual(row.components[0], {type:2,style:5,label:'Visit website',url:'https://members.example.test/'});
  const injected = await renderShareHead(template, {...branding, embedDescription:'</script><img src=x onerror=alert(1)>'}, 'https://example.test');
  assert.doesNotMatch(injected, /<img src=x/);
  assert.equal(payload(injected).component.type,17);
  assert.equal(validateBranding({embedTitle:'',embedDescription:''}), '');
  for (const heroMedia of ['', 'png', 'jpeg', 'webp', 'mp4', 'webm'])
    assert.equal(validateBranding({heroMedia}), '');
  assert.notEqual(validateBranding({heroMedia:'gif'}), '');
  assert.notEqual(validateBranding({heroMedia:'../../etc/passwd'}), '');
  assert.notEqual(validateBranding({heroMode:'image'}), '');
  assert.notEqual(validateBranding({heroImage:'data:image/png;base64,x'}), '');
  assert.notEqual(validateBranding({heroVideo:'mp4'}), '');
  assert.notEqual(validateBranding({embedDescription:'x'.repeat(301)}), '');
});

test('share images preserve complete wide and tall logos, decode ICO, and invalidate when branding changes', async () => {
  for (const [width,height] of [[1200,120],[120,1200]]) {
    const pixels = Buffer.alloc(width*height*4, 255);
    // Distinct stripes on both far edges prove neither end was cropped away.
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const i=(y*width+x)*4;
      pixels[i]=x<width/2 ? 255:0; pixels[i+1]=0; pixels[i+2]=x<width/2 ? 0:255;
    }
    const png=await sharp(pixels,{raw:{width,height,channels:4}}).png().toBuffer();
    const branding={mode:'image',logo:dataUrl(png)};
    const image=await shareImage(branding,'logo');
    assert.equal(image.width,480); assert.equal(image.height,160);
    const {data,info}=await sharp(image.bytes).raw().toBuffer({resolveWithObject:true});
    let red=0,blue=0;
    for(let i=0;i<data.length;i+=info.channels) if(data[i+3]>128) { if(data[i]>200&&data[i+2]<20)red++; if(data[i+2]>200&&data[i]<20)blue++; }
    assert.ok(red>0&&blue>0,'both far edges remain visible');
    assert.equal((await shareImage(branding,'logo')).version,image.version);
  }
  const png=await sharp({create:{width:32,height:32,channels:4,background:'#00ff00'}}).png().toBuffer();
  const header=Buffer.alloc(22);
  header.writeUInt16LE(1,2); header.writeUInt16LE(1,4); header[6]=32; header[7]=32;
  header.writeUInt16LE(1,10); header.writeUInt16LE(32,12); header.writeUInt32LE(png.length,14); header.writeUInt32LE(22,18);
  const ico=Buffer.concat([header,png]);
  const icon=await shareImage({favicon:'data:image/x-icon;base64,'+ico.toString('base64')},'icon');
  assert.equal((await sharp(icon.bytes).metadata()).width,64);
  const dib=Buffer.alloc(40+32*32*4+32*4);
  dib.writeUInt32LE(40,0);dib.writeInt32LE(32,4);dib.writeInt32LE(64,8);dib.writeUInt16LE(1,12);dib.writeUInt16LE(32,14);
  for(let i=40;i<40+32*32*4;i+=4){dib[i+2]=255;dib[i+3]=255;}
  const bmpHeader=Buffer.from(header);bmpHeader.writeUInt32LE(dib.length,14);
  const bmpIcon=await shareImage({favicon:'data:image/x-icon;base64,'+Buffer.concat([bmpHeader,dib]).toString('base64')},'icon');
  assert.equal((await sharp(bmpIcon.bytes).metadata()).height,64);
  assert.notEqual(bmpIcon.version,icon.version);
  const previous=process.env.APP_URL;
  try {
    process.env.APP_URL='https://public.example.test/private?ticket=secret';
    assert.equal(websiteUrl('http://internal:3000/'),'https://public.example.test/');
    process.env.APP_URL='https://user:password@example.test/';
    assert.equal(websiteUrl('https://fallback.example.test/path'),'https://fallback.example.test/');
  } finally { if(previous===undefined)delete process.env.APP_URL;else process.env.APP_URL=previous; }
  assert.equal(await shareImage({},'logo'),null);
  assert.equal(await shareImage({mode:'image',logo:'data:image/png;base64,bm90LXBuZw=='},'logo'),null);
  const fallback=await shareImage({mode:'text',logo:'ignored',bannerMode:'image',bannerLogo:dataUrl(png)},'logo');
  assert.equal(fallback.width,480);
  const html=await renderShareHead(template,{name:'My Site'},'https://example.test');
  assert.match(html,/<title>My Site — Membership<\/title>/);
  assert.doesNotMatch(html,/og:image|rel="icon"/);
  assert.equal(payload(html).component.components.length,2);
});

test('branding controls expose compact preview text and the homepage invite lives below Membership', async () => {
  const { BrandingSettings }=await tsImport('../src/components/BrandingSettings.tsx',import.meta.url);
  const { SalesLanding }=await tsImport('../src/components/SalesLanding.tsx',import.meta.url);
  const form=renderToStaticMarkup(React.createElement(BrandingSettings,{initial:{name:'Test'},onSaved:async()=>{}}));
  // Sharing tab is a click-to-edit Discord embed (manual edit boxes were
  // removed): title/description edit in place inside the preview, which
  // stays mounted (hidden) alongside the other tabs.
  assert.match(form,/Identity &amp; logos/); assert.match(form,/Colours/); assert.match(form,/Sharing/);
  assert.match(form,/Discord &amp; link preview/); assert.match(form,/discord-preview/);
  assert.match(form,/aria-label="Edit share title"/); assert.match(form,/aria-label="Edit share description"/);
  assert.match(form,/discord-subscribe[^>]*>Subscribe</);
  assert.doesNotMatch(form,/Embed title|Embed description|share-preview/);
  // Hero media is edited from the Identity preview's Edit background button;
  // one combined picker accepts image (≤5 MB) and video (≤25 MB) formats.
  assert.match(form,/Edit background/);
  assert.match(form,/accept="image\/png,image\/jpeg,image\/webp,video\/mp4,video\/webm"/);
  assert.doesNotMatch(form,/Hero image or video mode|heroMode|Using the default video/);
  // Branding previews: click-to-edit landing top, browser tab, favicon
  // sizes, banner/tagline, saved state.
  for (const label of [/Landing page top/,/aria-label="Edit site name"/,/aria-label="Edit banner text"/,
    /aria-label="Edit tagline"/,/Favicon browser tab preview/,/No favicon set/,
    /16 × 16/,/32 × 32/,/64 × 64/,/All changes saved/,
    /Navigation/,/Banner/,/Discord link preview/,/src="\/dusk\.mp4"/])
    assert.match(form,label);
  const icon='data:image/png;base64,iVBORw0KGgo=';
  const branded=renderToStaticMarkup(React.createElement(BrandingSettings,{
    initial:{name:'Acme',mode:'image',logo:icon,bannerMode:'image',bannerLogo:icon,bannerText:'Acme',
      tagline:'Watch more',favicon:icon,heroMedia:'webp'},onSaved:async()=>{}}));
  // Custom hero media previews in place and can be cleared back to the
  // default video from the preview's background actions.
  assert.match(branded,/src="\/api\/branding\/hero-media"/);
  assert.match(branded,/Clear background/); assert.match(branded,/Edit background/);
  assert.doesNotMatch(branded,/Custom image|Clear hero media|preview on dark|preview on light/);
  assert.match(branded,/Watch more/); assert.match(branded,/Acme — Membership/);
  // Admin purple theme tokens + preview styles ship in the stylesheet.
  const css=readFileSync('src/index.css','utf8');
  assert.match(css,/--brand-accent: #8000ff/);
  assert.match(css,/--admin-accent: var\(--brand-accent\)/);
  assert.match(css,/--color-indigo-600: var\(--brand-accent\)/);
  assert.match(css,/\.admin input\[type='checkbox'\][^{]*\{ accent-color: var\(--admin-accent\)/);
  assert.match(css,/\.branding-landing-preview/); assert.match(css,/\.branding-tab-preview/);
  const props={config:{discordInviteUrl:'https://discord.gg/example'},selected:'monthly',onSelect:()=>{},mode:null,setMode:()=>{},onSignedIn:()=>{}};
  const landing=renderToStaticMarkup(React.createElement(SalesLanding,props));
  assert.match(landing,/href="https:\/\/discord.gg\/example"[^>]*>/);
  assert.ok(landing.indexOf('poster-discord')>landing.indexOf('poster-sub'));
  assert.match(landing,/Join our Discord/);
  const noInvite=renderToStaticMarkup(React.createElement(SalesLanding,{...props,config:{}}));
  assert.doesNotMatch(noInvite,/poster-discord/);
  // No synced library stats: no library banner or placeholder at all.
  assert.doesNotMatch(noInvite,/library-banner/);
  // One connected source: generic Library banner (the source app is
  // deliberately not named) with title count and size as hero numbers.
  const oneLibrary=renderToStaticMarkup(React.createElement(SalesLanding,{...props,config:{libraryStats:[{id:'jellyfin',name:'Jellyfin',totalBytes:12.4e12,itemCount:3210}]}}));
  assert.match(oneLibrary,/library-banner-label">Library</);
  assert.match(oneLibrary,/library-banner-value">3,210</);
  assert.match(oneLibrary,/library-banner-stat-label">Titles</);
  assert.match(oneLibrary,/library-banner-value">12\.4<span class="library-banner-unit">TB<\/span>/);
  assert.doesNotMatch(oneLibrary,/Jellyfin|poster-library/);
  // The server sends only the winning scan-priority source; totals are
  // never summed across mirrored sources, and the app stays unnamed.
  const manyLibraries=renderToStaticMarkup(React.createElement(SalesLanding,{...props,config:{libraryStats:[
    {id:'plex',name:'Plex',totalBytes:12.1e12,itemCount:3200},
  ]}}));
  assert.match(manyLibraries,/library-banner-value">12\.1<span class="library-banner-unit">TB<\/span>/);
  assert.match(manyLibraries,/library-banner-value">3,200</);
  assert.doesNotMatch(manyLibraries,/Plex|24\.5|largest connected library|poster-library/);
  // Default hero is the stock video, autoplaying muted on a loop.
  assert.match(noInvite,/<video[^>]*src="\/dusk\.mp4"/);
  assert.match(noInvite,/autoPlay|autoplay/); assert.match(noInvite,/muted/); assert.match(noInvite,/loop/);
  // One combined hero setting: image formats render <img>, video formats <video>.
  for (const heroMedia of ['png','jpeg','webp']) {
    const html=renderToStaticMarkup(React.createElement(SalesLanding,{...props,config:{branding:{heroMedia}}}));
    assert.match(html,/<img[^>]*class="poster-art poster-art-image"[^>]*src="\/api\/branding\/hero-media"/);
    assert.doesNotMatch(html,/<video/);
  }
  for (const heroMedia of ['mp4','webm']) {
    const html=renderToStaticMarkup(React.createElement(SalesLanding,{...props,config:{branding:{heroMedia}}}));
    assert.match(html,/<video[^>]*src="\/api\/branding\/hero-media"/);
    assert.doesNotMatch(html,/poster-art-image/);
  }
});

test('brand colour scheme defaults, validation, presets and public config', async () => {
  const { colorPresets, colorVariables, defaultBranding, defaultColors, deriveColors, normalizeColors } =
    await tsImport('../src/branding.ts', import.meta.url);
  const { BrandingSettings } = await tsImport('../src/components/BrandingSettings.tsx', import.meta.url);
  // Defaults are the original purple theme; partial/invalid values merge safely.
  assert.equal(defaultBranding.colors, defaultColors);
  assert.equal(defaultColors.accent, '#8000ff');
  assert.deepEqual(normalizeColors(), defaultColors);
  assert.deepEqual(normalizeColors({ accent: '#ABC' }), { ...defaultColors, accent: '#aabbcc' });
  assert.deepEqual(normalizeColors({ accent: 'red' }), defaultColors);
  assert.equal(colorVariables({ accent: '#123456' })['--brand-accent'], '#123456');
  assert.equal(colorVariables()['--brand-background'], defaultColors.background);
  // Server validation: full/partial hex schemes pass, anything else fails.
  assert.equal(validateBranding({ colors: defaultColors }), '');
  assert.equal(validateBranding({ colors: { accent: '#abc', background: '#0D0A12' } }), '');
  for (const colors of [{ accent: 'red' }, { accent: '#12' }, { accent: '#12345g' },
    { nope: '#123456' }, { accent: 123 }, 'purple', ['#8000ff']])
    assert.notEqual(validateBranding({ colors }), '');
  // Presets are complete valid schemes, default purple first.
  assert.equal(colorPresets[0].name, 'Default purple');
  assert.equal(colorPresets.length, 8);
  assert.deepEqual(colorPresets.slice(-2).map((preset) => preset.name), ['Teal abyss', 'Rose gold']);
  for (const preset of colorPresets) assert.equal(validateBranding({ colors: preset.colors }), '');
  // Accent derivation: default accent reproduces the purple theme closely,
  // other accents tint the neutrals with their hue, greys stay grey, and
  // text/background contrast stays readable for any accent.
  const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const derivedDefault = deriveColors('#8000ff');
  for (const key of Object.keys(defaultColors))
    channels(derivedDefault[key]).forEach((v, i) =>
      assert.ok(Math.abs(v - channels(defaultColors[key])[i]) <= 4, key));
  assert.equal(deriveColors('#2563eb').accent, '#2563eb');
  assert.ok(channels(deriveColors('#2563eb').background)[2] > channels(deriveColors('#2563eb').background)[0]);
  assert.deepEqual(deriveColors('red'), defaultColors);
  const grey = deriveColors('#808080');
  for (const key of ['background', 'surface', 'text', 'border'])
    assert.equal(new Set(channels(grey[key])).size, 1, key);
  for (const accent of ['#8000ff', '#facc15', '#ffffff', '#000000', '#059669']) {
    const scheme = deriveColors(accent);
    assert.equal(validateBranding({ colors: scheme }), '');
    assert.ok(channels(scheme.text)[0] > 200 && channels(scheme.background)[0] < 40, accent);
  }
  assert.equal(defaultBranding.colorMode, 'basic');
  assert.equal(validateBranding({ colorMode: 'advanced' }), '');
  assert.notEqual(validateBranding({ colorMode: 'expert' }), '');
  // Controls: one combined layout — presets + editable current palette
  // (picker + hex for every colour; the accent swatch computes the scheme).
  // No Basic/Advanced toggle; stored colorMode values still validate.
  const form = renderToStaticMarkup(React.createElement(BrandingSettings, {
    initial: { ...defaultBranding, colors: { ...defaultColors, accent: '#123456' } },
    onSaved: async () => {},
  }));
  assert.match(form, /Colour scheme/);
  assert.doesNotMatch(form, />Basic</); assert.doesNotMatch(form, />Advanced</);
  assert.doesNotMatch(form, /branding-color-mode/);
  // The built-in Photoshop-style picker replaces the system colour input:
  // one picker button (and one hex input) per colour, no type="color".
  assert.equal((form.match(/branding-palette-picker/g) || []).length, Object.keys(defaultColors).length);
  assert.equal((form.match(/branding-palette-hex/g) || []).length, Object.keys(defaultColors).length);
  assert.doesNotMatch(form, /type="color"/);
  assert.match(form, /Accent \/ primary colour picker/);
  assert.doesNotMatch(form, /branding-color-accent-card/);
  assert.match(form, /Muted text colour picker/);
  assert.match(form, /Muted text hex value/);
  assert.match(form, /value="#123456"/);
  assert.match(form, /Default purple/); assert.match(form, /Reset to default purple/);
  // A stored advanced colorMode renders the same combined layout.
  const advanced = renderToStaticMarkup(React.createElement(BrandingSettings, {
    initial: { ...defaultBranding, colorMode: 'advanced', colors: { ...defaultColors, accent: '#123456' } },
    onSaved: async () => {},
  }));
  assert.equal((advanced.match(/branding-palette-picker/g) || []).length, Object.keys(defaultColors).length);
  assert.doesNotMatch(advanced, /type="color"/);
  assert.match(form, /branding-color-mock/);
  // Preview palettes: every preset shows all ten colours, and the current
  // palette is editable (labelled swatch pickers with hex inputs).
  assert.match(form, /Current palette/);
  assert.match(form, /branding-color-palette-editable/);
  assert.equal((form.match(/branding-palette-swatch/g) || []).length, (colorPresets.length + 1) * Object.keys(defaultColors).length);
  assert.match(form, /title="Muted text: #c0b3c9"/);
  assert.match(form, /--brand-accent:#123456/);
  // Public config carries branding (incl. colours); App applies them site-wide.
  const server = readFileSync('server.ts', 'utf8');
  assert.match(server, /\/api\/public-config[\s\S]*?branding: settings\.branding/);
  const app = readFileSync('src/App.tsx', 'utf8');
  assert.match(app, /colorVariables\(config\?\.branding\?\.colors\)/);
  assert.match(app, /document\.documentElement\.style\.setProperty/);
  const portalCss = readFileSync('src/components/member-portal.css', 'utf8');
  assert.match(portalCss, /--panel: var\(--brand-surface\)/);
});

test('plan cards show computed savings vs monthly only when cheaper', async () => {
  const { PlanPicker } = await tsImport('../src/components/PlanPicker.tsx', import.meta.url);
  const render = prices => renderToStaticMarkup(React.createElement(PlanPicker, {
    config: { currency: 'USD', freeTrialEnabled: true, ...prices },
    selected: 'monthly', onSelect: () => {},
  }));
  const cheaper = render({ monthlyPrice: 10, quarterlyPrice: 25, annualPrice: 100 });
  assert.match(cheaper, /plan-quarterly/); assert.match(cheaper, /plan-annual/);
  assert.match(cheaper, /Save \$5 \(17%\) vs monthly/);
  assert.match(cheaper, /Save \$20 \(17%\) vs monthly/);
  assert.equal((cheaper.match(/≈ \$8\.33\/mo/g) || []).length, 2);
  const notCheaper = render({ monthlyPrice: 10, quarterlyPrice: 30, annualPrice: 130 });
  assert.doesNotMatch(notCheaper, /plan-savings-note/);
  assert.doesNotMatch(notCheaper, /vs monthly/);
});

test('admin and member logins share the branded auth card design', async () => {
  const { AdminAccess } = await tsImport('../src/components/AdminAccess.tsx', import.meta.url);
  const { SalesLanding } = await tsImport('../src/components/SalesLanding.tsx', import.meta.url);
  const branding = { name: 'Acme', mode: 'text', icon: 'moon', logo: '' };
  const admin = renderToStaticMarkup(React.createElement(AdminAccess, { onSuccess: () => {}, branding }));
  assert.match(admin, /auth-card auth-card-admin/);
  assert.match(admin, /auth-badge[^>]*>[\s\S]*?Administration/);
  assert.match(admin, /Acme/);
  assert.match(admin, /Loading administration…/);
  assert.doesNotMatch(admin, /Welcome back|Sign in with a directory administrator account\./);
  const member = renderToStaticMarkup(React.createElement(SalesLanding, {
    config: { branding }, selected: 'monthly', onSelect: () => {},
    mode: 'login', setMode: () => {}, onLoginSuccess: () => {},
  }));
  assert.match(member, /auth-card-member/);
  assert.match(member, /auth-brand/);
  assert.match(member, /Sign in to manage your membership\./);
  assert.match(member, /aria-label="Show password"/);
  assert.match(member, /Forgot password\?/);
  const css = readFileSync('src/index.css', 'utf8');
  assert.match(css, /\.auth-card \{/);
  assert.match(css, /@keyframes auth-shake/);
  assert.match(css, /\.auth-eye \{/);
});
