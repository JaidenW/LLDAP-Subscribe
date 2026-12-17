import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHex, rgbaToHex, rgbToHsv, hsvToRgb, rgbToHsl, hslToRgb } from '../src/color.ts';
import { deriveColors, isHexColor, normalizeColors } from '../src/branding.ts';

test('hex parsing and formatting round-trip, including alpha', () => {
  assert.deepEqual(parseHex('#8000ff'), { r: 128, g: 0, b: 255, a: 1 });
  assert.deepEqual(parseHex('#f0a'), { r: 255, g: 0, b: 170, a: 1 });
  assert.equal(parseHex('#8000ff80').a, 128 / 255);
  assert.equal(parseHex('#80f8').a, 0x88 / 255);
  assert.equal(parseHex('8000ff'), null);
  assert.equal(parseHex('#12345'), null);
  assert.equal(rgbaToHex({ r: 128, g: 0, b: 255, a: 1 }), '#8000ff');
  assert.equal(rgbaToHex({ r: 128, g: 0, b: 255, a: 0.5 }), '#8000ff80');
  assert.equal(rgbaToHex(parseHex('#12345678')), '#12345678');
});

test('HSV and HSL conversions round-trip', () => {
  for (const hex of ['#8000ff', '#2563eb', '#059669', '#f6f2fa', '#0d0a12', '#808080', '#ff0000']) {
    const rgba = parseHex(hex);
    assert.equal(rgbaToHex(hsvToRgb(rgbToHsv(rgba))), hex, 'hsv ' + hex);
    assert.equal(rgbaToHex(hslToRgb(rgbToHsl(rgba))), hex, 'hsl ' + hex);
  }
  assert.deepEqual(rgbToHsv(parseHex('#ff0000')), { h: 0, s: 1, v: 1 });
  assert.deepEqual(rgbToHsl(parseHex('#ff0000')), { h: 0, s: 1, l: 0.5 });
  assert.equal(rgbaToHex(hsvToRgb({ h: 270, s: 1, v: 1 })), '#8000ff');
  assert.equal(rgbaToHex(hslToRgb({ h: 270, s: 1, l: 0.5 })), '#8000ff');
  // Alpha survives conversion helpers.
  assert.equal(hsvToRgb({ h: 0, s: 1, v: 1 }, 0.25).a, 0.25);
  assert.equal(hslToRgb({ h: 0, s: 1, l: 0.5 }, 0.25).a, 0.25);
});

test('palette pipeline accepts 8-digit hex alpha', () => {
  assert.equal(isHexColor('#8000ff80'), true);
  assert.equal(isHexColor('#80f8'), true);
  assert.equal(normalizeColors({ accent: '#8000FF80' }).accent, '#8000ff80');
  assert.equal(normalizeColors({ accent: '#80f8' }).accent, '#8800ff88');
  assert.equal(normalizeColors({ accent: '#8000ffff' }).accent, '#8000ff');
  // Accent alpha is kept; derived scheme colours stay opaque.
  const derived = deriveColors('#8000ff80');
  assert.equal(derived.accent, '#8000ff80');
  assert.match(derived.background, /^#[0-9a-f]{6}$/);
});

test('branding editor uses the built-in picker, not the system one', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(settings, /type="color"/);
  assert.match(settings, /ColorPickerButton/);
  const picker = readFileSync(new URL('../src/components/ColorPickerPopover.tsx', import.meta.url), 'utf8');
  assert.match(picker, /color-picker-square/);
  assert.match(picker, /color-picker-hue/);
  assert.match(picker, /color-picker-alpha/);
  assert.match(picker, /EyeDropper/);
  assert.match(picker, /Escape/);
  assert.match(picker, /'HEX'|'RGBA'|'HSLA'/);
});

test('branding sections are tabs, palette fits, picker flips above', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  assert.match(settings, /branding-tabs/);
  assert.match(settings, /role="tablist"/);
  for (const id of ['identity', 'colours', 'sharing'])
    assert.match(settings, new RegExp("tab !== '" + id + "'"));
  // No standalone Preview tab: the live preview lives in Identity & logos,
  // which is also the default tab.
  assert.doesNotMatch(settings, /\['preview', 'Preview'\]/);
  assert.match(settings, /useState<'identity' \| 'colours' \| 'sharing'>\('identity'\)/);
  assert.match(settings, /className="branding-live branding-identity-section" hidden=\{tab !== 'identity'\}/);
  // Identity & logos: one card — editable preview, toolbar, and the
  // favicon row integrated below a divider; the old discrete
  // site-name/logo/banner editing cards are gone.
  assert.equal((settings.match(/branding-identity-section/g) || []).length, 1);
  assert.match(settings, /<legend>Preview <span className="branding-section-where">/);
  assert.match(settings, /branding-favicon-row/);
  assert.doesNotMatch(settings, /<legend>Favicon /);
  for (const label of ['Site name', 'Navigation logo', 'Banner logo'])
    assert.doesNotMatch(settings, new RegExp('<legend>' + label + ' '));
  assert.doesNotMatch(settings, /Navigation logo image|Banner logo image/);
  // Neither card has a mode toggle (image presence derives it).
  // Brand icon, upload/remove survive in the toolbar.
  assert.match(settings, /branding-preview-toolbar/);
  assert.doesNotMatch(settings, /aria-label="Navigation logo mode"/);
  assert.doesNotMatch(settings, /aria-label="Banner logo mode"/);
  assert.doesNotMatch(settings, /branding-mode-toggle/);
  assert.doesNotMatch(settings, /change\('mode', mode\)/);
  assert.doesNotMatch(settings, /change\('bannerMode', mode\)/);
  assert.doesNotMatch(settings, /edited in the preview|Click text in the preview/);
  assert.match(settings, /change\('icon', icon\)/);
  assert.match(settings, /change\('logo', ''\)/);
  assert.match(settings, /change\('bannerLogo', ''\)/);
  assert.match(settings, /upload\('favicon', e\.target\.files\?\.\[0\]\)/);
  assert.match(settings, /change\('favicon', ''\)/);
  assert.doesNotMatch(settings, /Navigation bar preview\./);
  assert.match(settings, /branding-save-bar/);
  const picker = readFileSync(new URL('../src/components/ColorPickerPopover.tsx', import.meta.url), 'utf8');
  assert.match(picker, /color-picker-popover-above/);
  assert.match(picker, /innerHeight/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.branding-settings fieldset\[hidden\] \{ display:none; \}/);
  assert.match(css, /\.color-picker-popover-above \{ top:auto; bottom:calc\(100% \+ 6px\); \}/);
  assert.match(css, /\.color-picker-popover \{ width:220px;/);
  assert.match(css, /\.branding-color-palette-current \{ width:100%; \}/);
  assert.match(css, /\.branding-identity-section \{ border-color:var\(--brand-border-strong\);/);
  assert.match(css, /\.branding-section-where \{/);
});

test('branding save bar floats only while unsaved, with revert', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  // Bar shows for dirty edits or a pending hero pick, and only then.
  assert.match(settings, /const showSaveBar = dirty \|\| pendingHero !== null;/);
  assert.match(settings, /\{showSaveBar && \(/);
  assert.doesNotMatch(settings, /Discard unsaved changes/);
  // Revert discards value, hex drafts, and the pending hero pick.
  assert.match(settings, /function revertChanges\(\) \{[\s\S]*?setValue\(saved\);[\s\S]*?setHexDrafts\(saved\.colors\);[\s\S]*?setPending\(null\);/);
  assert.match(settings, /Revert changes/);
  // Success becomes a transient notice once the bar hides.
  assert.match(settings, /setNotice\('Branding saved\.'\);/);
  assert.match(settings, /branding-saved-notice/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.branding-save-bar \{ position:fixed; left:50%; bottom:calc\(76px \+ env\(safe-area-inset-bottom, 0px\)\); transform:translateX\(-50%\); z-index:1100;/);
  assert.doesNotMatch(css, /\.branding-save-bar \{ position:sticky/);
  assert.match(css, /@keyframes branding-save-bar-in/);
  // Scan toast stacks above the bar on narrow screens.
  const memberApps = readFileSync(new URL('../src/components/member-apps.css', import.meta.url), 'utf8');
  assert.match(memberApps, /@media \(max-width: 760px\) \{[\s\S]*?\.library-scan-toast \{ bottom: calc\(140px/);
});

test('live preview is editable in place', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  // Inline text editing: contentEditable, Enter commits, Esc cancels.
  assert.match(settings, /function EditablePreviewText/);
  assert.match(settings, /contentEditable=\{editing\}/);
  assert.match(settings, /e\.key === 'Enter'[\s\S]*?finish\(true\)/);
  assert.match(settings, /e\.key === 'Escape'[\s\S]*?finish\(false\)/);
  assert.match(settings, /onBlur=\{\(\) => finish\(true\)\}/);
  // Site name, banner text, and tagline sync into branding state.
  for (const key of ['name', 'bannerText', 'tagline'])
    assert.match(settings, new RegExp("onCommit=\\{\\(next\\) => change\\('" + key + "', next\\)\\}"));
  // Logo and hero clicks trigger their uploads.
  assert.match(settings, /previewLogoInput\.current\?\.click\(\)/);
  assert.match(settings, /previewBannerInput\.current\?\.click\(\)/);
  assert.match(settings, /previewHeroInput\.current\?\.click\(\)/);
  assert.match(settings, /upload\('logo', e\.target\.files/);
  assert.match(settings, /upload\('bannerLogo', e\.target\.files/);
  // Logo/banner/favicon pickers are simply labelled Browse.
  assert.equal((settings.match(/>Browse<\/button>/g) ?? []).length, 3);
  assert.doesNotMatch(settings, />\{value\.(?:logo|bannerLogo) \? 'Replace/);
  assert.match(settings, /pickHero\(e\.target\.files/);
  assert.match(settings, /data-edit-hint=/);
  // Background editing is an explicit corner button, not a hover hint on
  // the whole hero (which overlapped the text hints).
  assert.match(settings, /className="branding-edit-background"[\s\S]*?Edit background/);
  assert.doesNotMatch(settings, /Click background to change hero media/);
  assert.doesNotMatch(settings, /branding-preview-hero/);
  assert.match(settings, /e\.stopPropagation\(\); start\(\)/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.branding-preview-editable:hover/);
  assert.match(css, /content:attr\(data-edit-hint\)/);
  assert.match(css, /\.branding-background-actions \{ position:absolute; top:12px; right:12px;/);
  // No Hero media tab: background upload/clear live on the preview.
  assert.doesNotMatch(settings, /\['hero', 'Hero media'\]/);
  assert.doesNotMatch(settings, /tab !== 'hero'/);
  assert.match(settings, /Upload background/);
  assert.match(settings, /Clear background/);
  assert.match(settings, /void uploadHero\(\)/);
  assert.match(settings, /void clearHero\(\)/);
  // Sharing preview looks like a real Discord message + embed.
  assert.match(settings, /discord-preview/);
  assert.match(settings, /discord-username/);
  assert.match(settings, /discord-timestamp/);
  assert.match(settings, /discord-embed-title/);
  assert.doesNotMatch(settings, /share-preview/);
  assert.match(css, /\.discord-preview \{ background:#313338;/);
  assert.match(css, /\.discord-embed \{[^}]*background:#2b2d31; border-left:4px solid/);
  assert.match(css, /\.discord-embed-title \{[^}]*color:#00a8fc;/);
  // Share title/description edit in place, syncing the form fields;
  // committing the default text clears back to blank (auto).
  assert.match(settings, /label="share title"[\s\S]*?change\('embedTitle'/);
  assert.match(settings, /label="share description"[\s\S]*?change\('embedDescription'/);
  // No upload affordance in Sharing: the embed image comes from the
  // Identity logos and is not clickable.
  assert.doesNotMatch(settings, /replace share image/i);
  assert.doesNotMatch(settings, /Add share image/); 
  // Preview-only editing: no manual embed title/description inputs and
  // no Sharing subtitles; the embed site name edits the site name.
  assert.doesNotMatch(settings, /<label>Embed title/);
  assert.doesNotMatch(settings, /<label>Embed description/);
  assert.doesNotMatch(settings, /Leave blank to use the site name/);
  assert.doesNotMatch(settings, /Link preview as shared on Discord/);
  assert.match(settings, /discord-embed-site">[\s\S]*?label="site name"[\s\S]*?change\('name', next\)/);
  // Subscribe is a Discord component button row directly below the
  // embed (real Discord placement, inside the message preview); no
  // Browse/Open page/upload option in Sharing, and no empty-image
  // placeholder.
  assert.doesNotMatch(settings, /Open page/);
  assert.doesNotMatch(settings, /discord-embed-image-empty/);
  assert.doesNotMatch(settings, /discord-sharing-actions/);
  assert.doesNotMatch(settings, /discord-embed-actions/);
  assert.match(settings, /discord-embed-image[\s\S]*?<\/div>\s*<div className="discord-component-row">[\s\S]*?discord-subscribe" href="\/" target="_blank"[^>]*>\s*Subscribe/);
  assert.doesNotMatch(css, /discord-embed-image-empty/);
  assert.doesNotMatch(css, /discord-open-page/);
  assert.doesNotMatch(css, /discord-sharing-actions/);
  assert.doesNotMatch(css, /discord-embed-actions/);
  assert.match(css, /\.discord-component-row \{ display:flex; flex-wrap:wrap; gap:8px; margin-top:8px; \}/);
  assert.match(css, /\.discord-subscribe \{[^}]*height:32px;[^}]*background:#5865f2;/);
  // Button text white in every state, beating .admin a link purple.
  assert.match(css, /\.admin a\.discord-subscribe, \.admin a\.discord-subscribe:hover, \.admin a\.discord-subscribe:visited, \.admin a\.discord-subscribe:active, \.admin a\.discord-subscribe:focus-visible \{ color:#fff; \}/);
  // Pixel-matched to Discord: 72px avatar gutter, 520px embed,
  // 8px 16px 16px 12px embed padding, 12/16/14px type scale.
  assert.match(css, /\.discord-message \{ position:relative; padding:2px 48px 2px 72px; \}/);
  assert.match(css, /\.discord-avatar \{ position:absolute; left:16px; top:2px; width:40px; height:40px;/);
  assert.match(css, /\.discord-embed \{ margin-top:8px; width:fit-content; max-width:min\(520px,100%\); background:#2b2d31; border-left:4px solid var\(--brand-accent\); border-radius:4px; padding:8px 16px 16px 12px; \}/);
  assert.match(css, /\.discord-embed-site \{ margin-top:8px; color:#dbdee1; font-size:12px; font-weight:400; line-height:16px; \}/);
  assert.match(css, /\.discord-embed-title \{ display:inline-block; margin-top:8px; color:#00a8fc; font-size:16px; font-weight:600; line-height:22px;/);
  assert.match(css, /\.discord-embed-description \{ margin:8px 0 0; color:#dbdee1; font-size:14px; font-weight:400; line-height:18px;/);
  assert.match(css, /\.discord-embed-image \{ display:block; margin-top:16px;[^}]*max-width:min\(400px,100%\); max-height:300px; border-radius:4px;/); 
  assert.doesNotMatch(css, /branding-preview-hero/);
});

test('preview toolbar is two equal symmetrical columns', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  // Both groups share head/controls rows; neither keeps a where-label
  // subtitle, so no dead space under either card. Remove keeps its slot
  // (disabled) so button widths never change with state.
  assert.equal((settings.match(/branding-toolbar-head/g) || []).length, 2);
  assert.equal((settings.match(/branding-toolbar-controls/g) || []).length, 2);
  assert.equal((settings.match(/branding-toolbar-where/g) || []).length, 0);
  assert.doesNotMatch(settings, /Top navigation bar/);
  assert.doesNotMatch(settings, /Landing hero, over the background/);
  assert.doesNotMatch(settings, /branding-toolbar-secondary" aria-hidden/);
  // Both cards reserve controls + secondary rows in Text and Image mode,
  // so switching mode never expands the card; content fades in.
  assert.equal((settings.match(/branding-toolbar-secondary/g) || []).length, 2);
  assert.match(settings, /key=\{value\.logo \? 'image' : 'text'\} className="branding-toolbar-mode"/);
  assert.match(settings, /key=\{value\.bannerLogo \? 'image' : 'text'\} className="branding-toolbar-mode"/);
  assert.match(settings, /disabled=\{!value\.logo\}/);
  assert.match(settings, /disabled=\{!value\.bannerLogo\}/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.branding-preview-toolbar \{ display:grid; grid-template-columns:1fr 1fr;/);
  assert.match(css, /\.branding-toolbar-group \{ display:flex; flex-direction:column;/);
  assert.match(css, /\.branding-favicon-row \{ display:grid; grid-template-columns:1fr 1fr;/);
  assert.match(css, /\.branding-toolbar-controls > button \{ flex:1 1 0;/);
  assert.match(css, /@media \(max-width:640px\) \{ \.branding-preview-toolbar \{ grid-template-columns:1fr; \} \}/);
  assert.match(css, /\.branding-toolbar-group \{[^}]*min-height:170px;/);
  assert.match(css, /\.branding-toolbar-controls, \.branding-toolbar-secondary \{[^}]*height:36px;/);
  assert.match(css, /\.branding-toolbar-mode \{[^}]*animation:branding-toolbar-fade \.18s ease-out;/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\) \{ \.branding-toolbar-mode \{ animation:none; \} \}/);
});

test('favicon tab preview is realistic tab size, not full width', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  assert.match(settings, /faviconPreview\(16\)/);
  assert.match(settings, /\[16, 32, 64\]\.map/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.branding-tab-preview \{[^}]*width:min\(280px,100%\);/);
  assert.doesNotMatch(css, /\.branding-tab-preview \{[^}]*width:100%;/);
  assert.match(css, /\.branding-tab \.branding-favicon-size \{ width:16px; height:16px; \}/);
});

test('identity sub-cards sit close to the original background, header barely lighter', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  const card = /background:color-mix\(in srgb, var\(--brand-background\) 70%, var\(--brand-surface\)\);/;
  assert.match(css, new RegExp(`\\.branding-toolbar-group \\{[^}]*${card.source}`));
  assert.match(css, new RegExp(`\\.branding-favicon-preview \\{[^}]*${card.source}`));
  assert.match(css, /\.branding-toolbar-head \{[^}]*background:color-mix\(in srgb, var\(--brand-background\) 58%, var\(--brand-surface\)\);/);
  assert.doesNotMatch(css, /\.branding-toolbar-group \{[^}]*background:var\(--brand-background\);/);
  assert.doesNotMatch(css, /\.branding-favicon-preview \{[^}]*background:var\(--brand-background\);/);
});

test('logo, banner and favicon Browse buttons share one style', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.equal((settings.match(/className="branding-browse-button"[\s\S]*?>Browse<\/button>/g) ?? []).length, 3);
  assert.match(css, /\.admin \.branding-browse-button, \.admin input\[type='file'\]::file-selector-button \{[^}]*background:var\(--admin-accent-soft\);/);
});

test('toolbar titles sit in a distinct header band with the toggle', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.branding-toolbar-head \{[^}]*margin:-14px -16px 2px;[^}]*border-bottom:1px solid var\(--brand-border\);[^}]*border-radius:10px 10px 0 0;/);
  assert.match(css, /\.branding-toolbar-head > span:first-child \{[^}]*font-size:16\.5px;[^}]*font-weight:600;/);
  assert.match(css, /\.branding-toolbar-group \{ min-height:170px; \}/);
});

test('icon selector shows the selected glyph instead of an Icon label', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  const brandMark = readFileSync(new URL('../src/components/BrandMark.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(settings, /import \{ BrandIcon \} from '\.\/BrandMark';/);
  assert.match(settings, /<span className="branding-icon-selected" aria-hidden="true"><BrandIcon icon=\{value\} \/><\/span>/);
  assert.doesNotMatch(settings, /branding-toolbar-field">Icon/);
  assert.match(brandMark, /export function BrandIcon\(\{ icon \}/);
  assert.match(brandMark, /icon === 'none'/);
  assert.match(css, /\.branding-icon-selected \{[^}]*width:36px; height:36px;/);
  assert.match(css, /\.branding-icon-selected svg \{ width:20px; height:20px; \}/);
});

test('glyph selector popover grid with more glyphs, inline row', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  const brandMark = readFileSync(new URL('../src/components/BrandMark.tsx', import.meta.url), 'utf8');
  const branding = readFileSync(new URL('../src/branding.ts', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../server/branding.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  for (const icon of ['aperture','play','film','tv','moon','sparkles','clapperboard','popcorn','rocket','crown','gem','zap','star','heart','ghost','cat','radio','music','gamepad','none']) {
    assert.match(branding, new RegExp(`'${icon}',`));
    assert.match(server, new RegExp(`'${icon}'`));
    if (icon !== 'none') assert.match(brandMark, new RegExp(`${icon}:`));
  }
  assert.match(settings, /function GlyphSelector/);
  assert.match(settings, /aria-haspopup="listbox" aria-expanded=\{open\}/);
  assert.match(settings, /branding-icon-popover-above/);
  assert.match(settings, /ArrowDown: cols/);
  assert.match(settings, /e\.key === 'Escape'/);
  assert.match(settings, /pointerdown/);
  assert.doesNotMatch(settings, /<select aria-label="Navigation icon"/);
  assert.match(css, /\.branding-icon-field \{[^}]*display:flex; flex-direction:row;[^}]*height:36px;/);
  assert.match(css, /\.branding-icon-popover \{[^}]*grid-template-columns:repeat\(5, 64px\);/);
  assert.match(css, /\.branding-icon-popover-above \{[^}]*bottom:calc\(100% \+ 6px\);/);
  assert.match(css, /\.branding-icon-tile-selected \{[^}]*border-color:var\(--brand-accent\);/);
});

test('tagline shows in banner image mode; alt text field has no title or subtitle', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  const landing = readFileSync(new URL('../src/components/SalesLanding.tsx', import.meta.url), 'utf8');
  // Tagline is not gated on banner mode in preview or landing.
  assert.doesNotMatch(settings, /!\(value\.bannerMode === 'image' && value\.bannerLogo\) && \(\s*<span className="poster-sub">/);
  assert.match(settings, /<span className="poster-sub">[\s\S]*?value=\{value\.tagline\}/);
  assert.doesNotMatch(landing, /!\(config\?\.branding\?\.bannerMode==='image' && config\.branding\.bannerLogo\) && \(config\?\.branding\?\.tagline/);
  assert.match(landing, /\{\(config\?\.branding\?\.tagline \?\? 'Membership'\) && <div className="poster-sub">/);
  // Alt text input: placeholder + aria only, no visible label/title or helper.
  assert.match(settings, /<input maxLength=\{120\} value=\{value\.bannerAlt\} placeholder="Alt text" aria-label="Banner image alt text"/);
  assert.doesNotMatch(settings, /placeholder="Description"/);
  assert.doesNotMatch(settings, /branding-toolbar-field">Description/);
  // Where-labels removed; cards fit header/controls/secondary exactly
  // (170px, even 8px gaps, no dead space) and stay equal via stretch.
  assert.doesNotMatch(settings, /Landing hero, over the background/);
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /\.branding-preview-toolbar \{ display:grid; grid-template-columns:1fr 1fr; gap:12px 22px; align-items:stretch; \}/);
  assert.match(css, /\.branding-toolbar-group \{ min-height:170px; \}/);
  assert.doesNotMatch(css, /min-height:196px/);
});

test('banner mode derives from image presence; preview glyph opens selector', () => {
  const settings = readFileSync(new URL('../src/components/BrandingSettings.tsx', import.meta.url), 'utf8');
  const landing = readFileSync(new URL('../src/components/SalesLanding.tsx', import.meta.url), 'utf8');
  const branding = readFileSync(new URL('../src/branding.ts', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../server/branding.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  // No Banner toggle; upload/remove derives legacy bannerMode.
  assert.doesNotMatch(settings, /Banner logo mode/);
  assert.match(settings, /key === 'bannerLogo' \? \{ bannerMode: v \? 'image' as const : 'text' as const \}/);
  // Preview + landing: image overrides text whenever present, whatever
  // legacy bannerMode says; removing it returns to editable text.
  assert.match(settings, /\{value\.bannerLogo \? \(/);
  assert.doesNotMatch(settings, /value\.bannerMode === 'image'/);
  assert.match(landing, /config\?\.branding\?\.bannerLogo \? 'poster-image-heading'/);
  assert.doesNotMatch(landing, /bannerMode/);
  // Alt text is its own field; legacy payloads without it still validate
  // (bannerMode stays in the type/defaults and server enum).
  assert.match(branding, /bannerAlt: string;/);
  assert.match(branding, /bannerAlt: '',/);
  assert.match(branding, /bannerMode: 'text' \| 'image';/);
  assert.match(server, /\['bannerAlt', 120\]/);
  assert.match(server, /\['mode', 'bannerMode'\]/);
  assert.match(settings, /alt=\{value\.bannerAlt \|\| value\.bannerText \|\| value\.name\}/);
  assert.match(landing, /alt=\{config\.branding\.bannerAlt \|\| config\.branding\.bannerText/);
  // Preview nav glyph is the same selector, anchored there, with hover
  // hint and a dashed placeholder when icon is none; toolbar selector
  // shares the component/state.
  assert.match(settings, /<GlyphSelector variant="preview" value=\{value\.icon\} onChange=\{\(icon\) => change\('icon', icon\)\} \/>/);
  assert.match(settings, /<GlyphSelector value=\{value\.icon\} onChange=\{\(icon\) => change\('icon', icon\)\} \/>/);
  assert.match(settings, /data-edit-hint="Click to choose icon"/);
  assert.match(settings, /value === 'none' \? ' branding-preview-glyph-none'/);
  assert.match(css, /\.branding-icon-field-preview \{ flex:none;/);
  assert.match(css, /\.branding-preview-glyph-none \{[^}]*border:1px dashed/);
  // Preview popover portals to body, fixed + clamped/flipped, so the
  // preview overflow cannot clip it; scroll/resize reposition it.
  assert.match(settings, /createPortal\(popover, document\.body\)/);
  assert.match(settings, /branding-icon-popover-fixed/);
  assert.match(settings, /window\.addEventListener\('scroll', place, true\)/);
  assert.match(settings, /window\.addEventListener\('resize', place\)/);
  assert.match(settings, /popoverRef\.current\?\.contains/);
  assert.match(css, /\.branding-icon-popover-fixed \{ position:fixed; z-index:1400; \}/);
  // Navigation likewise: no toggle, logo presence derives legacy mode,
  // BrandMark renders image over glyph+name regardless of legacy mode.
  const brandMark = readFileSync(new URL('../src/components/BrandMark.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(settings, /Navigation logo mode/);
  assert.match(settings, /key === 'logo' \? \{ mode: v \? 'image' as const : 'text' as const \}/);
  assert.match(settings, /\{value\.logo \? \(/);
  assert.doesNotMatch(settings, /value\.mode === 'image'/);
  assert.match(brandMark, /return branding\.logo \? \(/);
  assert.doesNotMatch(brandMark, /branding\.mode === 'image'/);
  // No edit-in-preview subtitles anywhere in the identity toolbar.
  assert.doesNotMatch(settings, /edited in the preview|Click text in the preview|branding-toolbar-note/);
});
