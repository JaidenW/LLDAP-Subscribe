import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { brandIcons, colorPresets, colorVariables, defaultBranding, defaultColors, deriveColors, isHexColor, normalizeColors, shareText, type BrandColors, type BrandIcon as BrandIconName, type Branding } from '../branding';
import { BrandIcon } from './BrandMark';
import { ColorPickerButton } from './ColorPickerPopover';

const heroVideoFormats = ['mp4', 'webm'];
const colorFields: { key: keyof BrandColors; label: string; hint: string }[] = [
  { key: 'accent', label: 'Accent / primary', hint: 'Buttons, selected plans and highlights.' },
  { key: 'accentBright', label: 'Accent bright', hint: 'Links, icons and hover states.' },
  { key: 'accentSoft', label: 'Accent soft', hint: 'Tinted panels and selected backgrounds.' },
  { key: 'background', label: 'Background', hint: 'Page background everywhere.' },
  { key: 'surface', label: 'Surface', hint: 'Cards and panels.' },
  { key: 'surfaceAlt', label: 'Surface alt', hint: 'Raised or alternate panels.' },
  { key: 'text', label: 'Text', hint: 'Headings and body text.' },
  { key: 'muted', label: 'Muted text', hint: 'Secondary text and labels.' },
  { key: 'border', label: 'Border', hint: 'Card and divider borders.' },
  { key: 'borderStrong', label: 'Border strong', hint: 'Input and emphasised borders.' },
];


// Glyph selector: button (selected glyph + name + chevron) opening a
// popover grid of glyph tiles. Keyboard navigable, Esc/outside close,
// flips above the button when there is not room below.
function GlyphSelector({ value, onChange, variant = 'toolbar' }: { value: BrandIconName; onChange: (icon: BrandIconName) => void; variant?: 'toolbar' | 'preview' }) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  // Preview variant renders through a portal with fixed positioning so
  // the preview's overflow:hidden cannot clip the popover.
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tileRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const label = (icon: string) => icon[0].toUpperCase() + icon.slice(1);
  const close = (refocus = false) => { setOpen(false); if (refocus) buttonRef.current?.focus(); };
  const place = () => {
    if (!buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    setAbove(window.innerHeight - rect.bottom < 300 && rect.top > 300);
    const width = 364;
    const height = 272;
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
    const top = rect.bottom + 6 + height > window.innerHeight && rect.top > height + 6
      ? rect.top - height - 6
      : Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - height - 8));
    setPos({ top, left });
  };
  const toggle = () => {
    if (!open) place();
    setOpen(!open);
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node) && !popoverRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(true); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    tileRefs.current[brandIcons.indexOf(value)]?.focus();
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const onGridKey = (e: React.KeyboardEvent, index: number) => {
    const cols = 5;
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
    if (e.key in moves) {
      e.preventDefault();
      const next = Math.min(brandIcons.length - 1, Math.max(0, index + moves[e.key]));
      tileRefs.current[next]?.focus();
    } else if (e.key === 'Home') { e.preventDefault(); tileRefs.current[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); tileRefs.current[brandIcons.length - 1]?.focus(); }
  };
  return (
    <div className={`branding-icon-field${variant === 'preview' ? ' branding-icon-field-preview' : ''}`} ref={rootRef}>
      {variant === 'preview' ? (
        <button
          ref={buttonRef}
          type="button"
          className={`branding-preview-glyph branding-preview-upload${value === 'none' ? ' branding-preview-glyph-none' : ''}`}
          data-edit-hint="Click to choose icon"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="Choose navigation icon"
          onClick={(e) => { e.stopPropagation(); toggle(); }}
        >
          <BrandIcon icon={value} />
        </button>
      ) : (
        <>
          <span className="branding-icon-selected" aria-hidden="true"><BrandIcon icon={value} /></span>
          <button ref={buttonRef} type="button" className="branding-icon-button" aria-haspopup="listbox" aria-expanded={open} aria-label="Navigation icon" onClick={toggle}>
            <span>{label(value)}</span>
            <span className="branding-icon-chevron" aria-hidden="true">▾</span>
          </button>
        </>
      )}
      {open && (() => {
        const popover = (
        <div
          ref={popoverRef}
          className={`branding-icon-popover${variant === 'preview' ? ' branding-icon-popover-fixed' : above ? ' branding-icon-popover-above' : ''}`}
          style={variant === 'preview' ? { top: pos.top, left: pos.left } : undefined}
          role="listbox"
          aria-label="Brand icon"
        >
          {brandIcons.map((icon, index) => (
            <button
              key={icon}
              ref={(el) => { tileRefs.current[index] = el; }}
              type="button"
              role="option"
              aria-selected={icon === value}
              className={`branding-icon-tile${icon === value ? ' branding-icon-tile-selected' : ''}`}
              onClick={() => { onChange(icon); close(true); }}
              onKeyDown={(e) => onGridKey(e, index)}
            >
              <BrandIcon icon={icon} />
              <span>{label(icon)}</span>
            </button>
          ))}
        </div>
        );
        return variant === 'preview' ? createPortal(popover, document.body) : popover;
      })()}
    </div>
  );
}

// Inline-editable text inside the live preview: click to edit in place,
// Enter or blur commits into branding state (floating save bar appears),
// Esc cancels. Uncontrolled while editing so the caret never jumps.
function EditablePreviewText({
  value,
  fallback,
  placeholder,
  label,
  maxLength,
  className = '',
  onCommit,
}: {
  value: string;
  fallback?: string;
  placeholder?: string;
  label: string;
  maxLength: number;
  className?: string;
  onCommit: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const finished = useRef(false);
  const shown = value || fallback || '';
  const start = () => {
    if (editing) return;
    finished.current = false;
    setEditing(true);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
  };
  const finish = (commit: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const el = ref.current;
    setEditing(false);
    if (!el) return;
    const next = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
    if (commit && next !== value) onCommit(next);
    else el.textContent = shown;
  };
  return (
    <span
      ref={ref}
      className={'branding-preview-editable' + (editing ? ' branding-preview-editing' : '') + (className ? ' ' + className : '')}
      data-edit-hint={editing ? 'Enter to apply · Esc to cancel' : 'Click to edit ' + label}
      role="textbox"
      aria-label={'Edit ' + label}
      tabIndex={0}
      contentEditable={editing}
      suppressContentEditableWarning
      spellCheck={false}
      onClick={(e) => { e.stopPropagation(); start(); }}
      onFocus={start}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); ref.current?.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); ref.current?.blur(); }
      }}
      onPaste={(e) => {
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' '));
      }}
    >
      {shown || placeholder}
    </span>
  );
}

export function BrandingSettings({
  initial,
  onSaved,
}: {
  initial?: Branding;
  onSaved: () => Promise<void>;
}) {
  const [saved, setSaved] = useState<Branding>({
    ...defaultBranding,
    ...initial,
    colorMode: initial?.colorMode === 'advanced' ? 'advanced' : 'basic',
    colors: normalizeColors(initial?.colors),
  });
  const [value, setValue] = useState<Branding>(saved);
  const [hexDrafts, setHexDrafts] = useState<BrandColors>(saved.colors);
  const [busy, setBusy] = useState(false);
  // Branding sections as tabs instead of one long scroll. Sections stay
  // mounted (hidden), so unsaved edits and hero picks survive tab switches.
  const [tab, setTab] = useState<'identity' | 'colours' | 'sharing'>('identity');
  const [message, setMessage] = useState('');
  // A hero file that has been picked and is being previewed locally, but
  // not uploaded yet. Uploading is a separate, explicit step.
  const [pendingHero, setPendingHero] = useState<{
    file: File;
    url: string;
    video: boolean;
  } | null>(null);
  const pendingHeroUrl = useRef('');
  // Preview click-to-upload inputs (nav logo, banner logo, hero media).
  const previewLogoInput = useRef<HTMLInputElement>(null);
  const previewBannerInput = useRef<HTMLInputElement>(null);
  const previewHeroInput = useRef<HTMLInputElement>(null);
  const faviconInput = useRef<HTMLInputElement>(null);
  // Cache-buster so a re-uploaded hero (same format, same URL) previews fresh.
  const [heroVersion, setHeroVersion] = useState(0);
  const dirty = JSON.stringify(value) !== JSON.stringify(saved);
  // Floating save bar: only while there is something unsaved, including a
  // hero file that has been picked but not uploaded yet.
  const showSaveBar = dirty || pendingHero !== null;
  // Transient confirmation shown after the bar hides (save / revert / hero).
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const change = (key: keyof Branding, v: string) => {
    // Neither card has a mode toggle: an uploaded image overrides the
    // text/glyph, removing it returns to text. mode/bannerMode are kept
    // derived for compatibility with older saved settings.
    setValue((current) => ({
      ...current,
      [key]: v,
      ...(key === 'logo' ? { mode: v ? 'image' as const : 'text' as const } : {}),
      ...(key === 'bannerLogo' ? { bannerMode: v ? 'image' as const : 'text' as const } : {}),
    }));
    setMessage('');
  };
  const setColors = (colors: BrandColors) => {
    const normalized = normalizeColors(colors);
    setValue((current) => ({ ...current, colors: normalized }));
    setHexDrafts(normalized);
    setMessage('');
  };
  const changeColor = (key: keyof BrandColors, v: string) => {
    if (isHexColor(v) && key === 'accent') {
      // One accent computes the whole scheme. Keep the typed
      // draft for the accent field; other drafts follow the derivation.
      const derived = deriveColors(v);
      setValue((current) => ({ ...current, colors: derived }));
      setHexDrafts({ ...derived, accent: v });
    } else {
      setHexDrafts((current) => ({ ...current, [key]: v }));
      if (isHexColor(v))
        setValue((current) => ({
          ...current,
          colors: normalizeColors({ ...current.colors, [key]: v }),
        }));
    }
    setMessage('');
  };
  // Full preview palette: every scheme colour as its own labelled swatch.
  const colorPalette = (colors: BrandColors, className = '') => (
    <span className={'branding-color-palette ' + className}>
      {colorFields.map(({ key, label }) => (
        <span
          key={key}
          className="branding-palette-swatch"
          title={label + ': ' + colors[key]}
          aria-label={label + ': ' + colors[key]}
        >
          <i style={{ background: colors[key] }} />
          <small>{label}</small>
          <code>{colors[key]}</code>
        </span>
      ))}
    </span>
  );
  // Editable current palette: each swatch opens the built-in colour
  // picker popover (ColorPickerPopover) beside a
  // hex input. Editing the accent recomputes the scheme (changeColor);
  // editing any other colour overrides just that one.
  const editablePalette = (
    <span className="branding-color-palette branding-color-palette-current branding-color-palette-editable">
      {colorFields.map(({ key, label, hint }) => (
        <span key={key} className="branding-palette-swatch branding-palette-edit" title={hint}>
          <span className="branding-color-preset-name">
            <span>{label}</span>
            <input
              type="text"
              className="branding-palette-hex"
              aria-label={label + ' hex value'}
              value={hexDrafts[key]}
              pattern="#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})"
              spellCheck={false}
              onChange={(e) => changeColor(key, e.target.value)}
            />
          </span>
          <ColorPickerButton
            label={label}
            value={value.colors[key]}
            onChange={(hex) => changeColor(key, hex)}
          />
        </span>
      ))}
    </span>
  );
  const previewStyle = colorVariables(value.colors) as CSSProperties;
  useEffect(
    () => () => {
      if (pendingHeroUrl.current) URL.revokeObjectURL(pendingHeroUrl.current);
    },
    [],
  );
  function setPending(file: File | null) {
    if (pendingHeroUrl.current) URL.revokeObjectURL(pendingHeroUrl.current);
    pendingHeroUrl.current = file ? URL.createObjectURL(file) : '';
    setPendingHero(
      file
        ? {
            file,
            url: pendingHeroUrl.current,
            video: file.type.startsWith('video/'),
          }
        : null,
    );
  }
  // Discard every unsaved branding edit, including a pending hero pick.
  function revertChanges() {
    setValue(saved);
    setHexDrafts(saved.colors);
    setPending(null);
    setMessage('');
    setNotice('Unsaved changes reverted.');
  }
  async function upload(key: 'logo' | 'bannerLogo' | 'favicon', file?: File) {
    if (!file) return;
    setMessage('');
    if (file.size > 2 * 1024 * 1024) {
      setMessage('Choose an image up to 2 MB.');
      return;
    }
    setBusy(true);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(Error('Could not read the file.'));
        reader.readAsDataURL(file);
      });
      if (
        key === 'favicon' &&
        file.type !== 'image/x-icon' &&
        file.type !== 'image/vnd.microsoft.icon' &&
        !file.name.toLowerCase().endsWith('.ico')
      ) {
        const image = new Image();
        image.src = data;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const context = canvas.getContext('2d')!;
        const scale = Math.min(64 / image.width, 64 / image.height);
        const width = image.width * scale,
          height = image.height * scale;
        context.drawImage(
          image,
          (64 - width) / 2,
          (64 - height) / 2,
          width,
          height,
        );
        change(key, canvas.toDataURL('image/png'));
      } else change(key, data);
    } catch {
      setMessage('Could not read this image.');
    } finally {
      setBusy(false);
    }
  }
  function pickHero(file?: File) {
    if (!file) return;
    setMessage('');
    const video = file.type.startsWith('video/');
    if (file.size > (video ? 25 : 5) * 1024 * 1024) {
      setMessage(video ? 'Choose a video up to 25 MB.' : 'Choose an image up to 5 MB.');
      return;
    }
    setPending(file);
    setMessage('Previewing the new background — upload it to make it live.');
  }
  async function uploadHero() {
    if (!pendingHero) return;
    setBusy(true);
    setMessage('');
    try {
      const r = await fetch('/api/admin/branding/hero-media', {
        method: 'POST',
        headers: { 'Content-Type': pendingHero.file.type },
        body: pendingHero.file,
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      const heroMedia = data.settings.branding.heroMedia;
      setValue((current) => ({ ...current, heroMedia }));
      setSaved((current) => ({ ...current, heroMedia }));
      setPending(null);
      setHeroVersion((version) => version + 1);
      await onSaved();
      setNotice('Background saved.');
    } catch (error) {
      setMessage((error as Error).message || 'Could not upload this file.');
    } finally {
      setBusy(false);
    }
  }
  async function clearHero() {
    setBusy(true);
    setMessage('');
    try {
      const r = await fetch('/api/admin/branding/hero-media', { method: 'DELETE' });
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      setValue((current) => ({ ...current, heroMedia: '' }));
      setSaved((current) => ({ ...current, heroMedia: '' }));
      setPending(null);
      setHeroVersion((version) => version + 1);
      await onSaved();
      setNotice('Background cleared; the default video is back.');
    } catch (error) {
      setMessage((error as Error).message || 'Could not clear the background.');
    } finally {
      setBusy(false);
    }
  }
  // What the landing hero shows right now, including an unsaved pick.
  const heroIsVideo = pendingHero
    ? pendingHero.video
    : !value.heroMedia || heroVideoFormats.includes(value.heroMedia);
  const heroSrc = pendingHero
    ? pendingHero.url
    : value.heroMedia
      ? `/api/branding/hero-media${heroVersion ? `?v=${heroVersion}` : ''}`
      : '/dusk.mp4';
  function heroMediaPreview(className: string) {
    return heroIsVideo ? (
      <video
        className={className}
        src={heroSrc}
        poster={pendingHero || value.heroMedia ? undefined : '/dusk.webp'}
        autoPlay
        muted
        loop
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        aria-label="Background preview"
      />
    ) : (
      <img className={className} src={heroSrc} alt="Background preview" />
    );
  }
  const faviconPreview = (size: number) =>
    value.favicon ? (
      <img
        className="branding-favicon-size"
        src={value.favicon}
        alt=""
        width={size}
        height={size}
      />
    ) : (
      <span
        className="branding-favicon-size branding-favicon-default"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        {(value.name || defaultBranding.name).charAt(0).toUpperCase()}
      </span>
    );
  return (
    <form
      className="portal-panel branding-settings portal-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMessage('');
        try {
          const r = await fetch('/api/admin/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ branding: value }),
          });
          const data = await r.json();
          if (!r.ok) throw Error(data.error);
          setSaved(value);
          await onSaved();
          setNotice('Branding saved.');
        } catch (error) {
          setMessage((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="branding-heading">
        <h3>Branding</h3>
        <span className={showSaveBar ? 'branding-state branding-state-dirty' : 'branding-state'}>
          {showSaveBar ? 'Unsaved changes' : 'All changes saved'}
        </span>
      </div>
      {message && !showSaveBar && (
        <p className="branding-message" role="status">{message}</p>
      )}
      <div className="branding-tabs" role="tablist" aria-label="Branding sections">
        {([
          ['identity', 'Identity & logos'],
          ['colours', 'Colours'],
          ['sharing', 'Sharing'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'branding-tab-active' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <fieldset disabled={busy} className="branding-live branding-identity-section" hidden={tab !== 'identity'}>
        <legend>Preview <span className="branding-section-where">Landing page top</span></legend>
        <div className="branding-landing-preview" style={previewStyle}>
          <div className="branding-landing-nav brand">
            {value.logo ? (
              <button
                type="button"
                className="branding-preview-upload"
                data-edit-hint="Click to replace navigation logo"
                aria-label="Replace navigation logo"
                onClick={() => previewLogoInput.current?.click()}
              >
                <img className="brand-image" src={value.logo} alt={value.name} />
              </button>
            ) : (
              <>
                <GlyphSelector variant="preview" value={value.icon} onChange={(icon) => change('icon', icon)} />
                <EditablePreviewText
                  value={value.name}
                  fallback={defaultBranding.name}
                  label="site name"
                  maxLength={80}
                  onCommit={(next) => change('name', next)}
                />
              </>
            )}
          </div>
          <div className="branding-landing-hero">
            {heroMediaPreview('branding-landing-hero-media')}
            <div className="branding-background-actions">
              {pendingHero ? (
                <>
                  <button type="button" className="branding-edit-background" disabled={busy} onClick={() => void uploadHero()}>
                    Upload background
                  </button>
                  <button type="button" className="branding-edit-background" disabled={busy} onClick={() => setPending(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="branding-edit-background"
                    onClick={() => previewHeroInput.current?.click()}
                  >
                    Edit background
                  </button>
                  {value.heroMedia && (
                    <button type="button" className="branding-edit-background" disabled={busy} onClick={() => void clearHero()}>
                      Clear background
                    </button>
                  )}
                </>
              )}
            </div>
            <div className="branding-landing-hero-text">
              {value.bannerLogo ? (
                <button
                  type="button"
                  className="branding-preview-upload"
                  data-edit-hint="Click to replace banner logo"
                  aria-label="Replace banner logo"
                  onClick={(e) => { e.stopPropagation(); previewBannerInput.current?.click(); }}
                >
                  <img
                    className="branding-landing-banner-logo"
                    src={value.bannerLogo}
                    alt={value.bannerAlt || value.bannerText || value.name}
                  />
                </button>
              ) : (
                <strong>
                  <EditablePreviewText
                    value={value.bannerText}
                    fallback={defaultBranding.bannerText}
                    label="banner text"
                    maxLength={120}
                    onCommit={(next) => change('bannerText', next)}
                  />
                </strong>
              )}
              <span className="poster-sub">
                <i />
                <EditablePreviewText
                  value={value.tagline}
                  placeholder="Add a tagline"
                  label="tagline"
                  maxLength={200}
                  className={value.tagline ? '' : 'branding-preview-placeholder'}
                  onCommit={(next) => change('tagline', next)}
                />
                <i />
              </span>
            </div>
          </div>
          <input
            ref={previewLogoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => { void upload('logo', e.target.files?.[0]); e.target.value = ''; }}
          />
          <input
            ref={previewBannerInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => { void upload('bannerLogo', e.target.files?.[0]); e.target.value = ''; }}
          />
          <input
            ref={previewHeroInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => { pickHero(e.target.files?.[0]); e.target.value = ''; }}
          />
        </div>
        <div className="branding-preview-toolbar" aria-label="Logo options">
          <span className="branding-toolbar-group">
            <span className="branding-toolbar-head">
              <span>Navigation</span>
            </span>
            <span key={value.logo ? 'image' : 'text'} className="branding-toolbar-mode">
              <span className="branding-toolbar-controls">
                <button type="button" className="branding-browse-button" aria-label={value.logo ? 'Replace logo' : 'Upload logo'} onClick={() => previewLogoInput.current?.click()}>Browse</button>
                <button type="button" disabled={!value.logo} onClick={() => change('logo', '')}>Remove</button>
              </span>
              <span className="branding-toolbar-secondary">
                <GlyphSelector value={value.icon} onChange={(icon) => change('icon', icon)} />
              </span>
            </span>
          </span>
          <span className="branding-toolbar-group">
            <span className="branding-toolbar-head">
              <span>Banner</span>
            </span>
            <span key={value.bannerLogo ? 'image' : 'text'} className="branding-toolbar-mode">
              <span className="branding-toolbar-controls">
                <button type="button" className="branding-browse-button" aria-label={value.bannerLogo ? 'Replace banner' : 'Upload banner'} onClick={() => previewBannerInput.current?.click()}>Browse</button>
                <button type="button" disabled={!value.bannerLogo} onClick={() => change('bannerLogo', '')}>Remove</button>
              </span>
              <span className="branding-toolbar-secondary">
                <span className="branding-toolbar-field">
                  <input maxLength={120} value={value.bannerAlt} placeholder="Alt text" aria-label="Banner image alt text" onChange={(e) => change('bannerAlt', e.target.value)} />
                </span>
              </span>
            </span>
          </span>
        </div>
        <div className="branding-favicon-row">
          <div className="branding-favicon-controls">
            <span className="branding-favicon-head">
              <strong>Favicon</strong>
              <span className="branding-section-where">Browser tab icon</span>
            </span>
            <span className="branding-favicon-file">
              Favicon or source image
              <button type="button" className="branding-browse-button" aria-label={value.favicon ? 'Replace favicon' : 'Upload favicon'} disabled={busy} onClick={() => faviconInput.current?.click()}>Browse</button>
              <input
                ref={faviconInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,.ico"
                hidden
                aria-hidden="true"
                tabIndex={-1}
                disabled={busy}
                onChange={(e) => { void upload('favicon', e.target.files?.[0]); e.target.value = ''; }}
              />
            </span>
            <small>PNG, JPEG and WebP become a 64 × 64 PNG; ICO files are used directly.</small>
            {value.favicon ? (
              <span className="branding-favicon-actions">
                <small>{value.favicon !== saved.favicon ? 'Unsaved — Save branding to apply it.' : 'Saved.'}</small>
                <button type="button" onClick={() => change('favicon', '')}>Remove image</button>
              </span>
            ) : (
              <small>No favicon set — browsers use their default icon.</small>
            )}
          </div>
          <div className="branding-favicon-preview">
            <div className="branding-tab-preview" aria-label="Favicon browser tab preview">
              <div className="branding-tab">
                {faviconPreview(16)}
                <span>{value.name || defaultBranding.name} — Membership</span>
                <span aria-hidden="true">×</span>
              </div>
            </div>
            <div className="branding-favicon-sizes">
              {[16, 32, 64].map((size) => (
                <span key={size} className="branding-favicon-size-item">
                  {faviconPreview(size)}
                  <small>{size} × {size}</small>
                </span>
              ))}
            </div>
          </div>
        </div>
      </fieldset>
      <fieldset disabled={busy} hidden={tab !== 'colours'}>
        <legend>Colour scheme</legend>
        <p>
          Colours apply across the homepage, member portal and administration.
          Pick a preset, or change the accent in the current palette and the
          rest of the scheme is computed from it, then tweak any colour.
          The preview updates live and nothing changes for visitors until
          you save. Success, warning and danger colours stay fixed.
        </p>
        <div className="branding-color-presets" aria-label="Colour scheme presets">
          {colorPresets.map((preset) => (
            <button
              key={preset.name}
              type="button"
              className="branding-color-preset"
              aria-pressed={JSON.stringify(value.colors) === JSON.stringify(preset.colors)}
              onClick={() => setColors(preset.colors)}
            >
              <span className="branding-color-preset-name">
                <span>{preset.name}</span>
                <small>{preset.colors.accent}</small>
              </span>
              {colorPalette(preset.colors, 'branding-color-palette-preset')}
            </button>
          ))}
        </div>
        <div className="branding-current-palette">
          <strong>Current palette</strong>
          {editablePalette}
          <small>
            Click a swatch or type a hex value to override that colour.
            Changing the accent recomputes the whole scheme.
          </small>
        </div>
        <div className="branding-color-mock" style={previewStyle} aria-label="Colour scheme preview">
          <div className="branding-color-mock-nav">
            {value.name || defaultBranding.name}
            <span>Account</span>
          </div>
          <div className="branding-color-mock-body">
            <div className="branding-color-mock-card">
              <strong>Membership</strong>
              <p>Muted text on a surface card, with your accent for actions.</p>
              <div className="branding-color-mock-row">
                <span className="branding-color-mock-button">Subscribe</span>
                <span className="branding-color-mock-chip">Selected</span>
              </div>
            </div>
            <div className="branding-color-mock-alt">Alternate surface panel</div>
          </div>
        </div>
        <div className="branding-actions">
          <button type="button" onClick={() => setColors(defaultColors)}>
            Reset to default purple
          </button>
        </div>
        <small>Colour scheme preview — unsaved colours show here and in the live preview under Identity &amp; logos.</small>
      </fieldset>
      <fieldset disabled={busy} hidden={tab !== 'sharing'}>
        <legend>Discord &amp; link preview</legend>
        <div className="discord-preview" aria-label="Discord link preview">
          <div className="discord-message">
            {value.favicon ? <img className="discord-avatar" src={value.favicon} alt="" /> : <span className="discord-avatar discord-avatar-fallback">{faviconPreview(40)}</span>}
            <div className="discord-message-body">
              <div className="discord-message-head">
                <span className="discord-username">{value.name}</span>
                <span className="discord-timestamp">Today at 12:00 PM</span>
              </div>
              <span className="discord-link">https://example.com</span>
              <div className="discord-embed">
                <div className="discord-embed-site">
                  <EditablePreviewText
                    value={value.name}
                    fallback={defaultBranding.name}
                    label="site name"
                    maxLength={80}
                    onCommit={(next) => change('name', next)}
                  />
                </div>
                <span className="discord-embed-title">
                  <EditablePreviewText
                    value={value.embedTitle}
                    fallback={shareText({ name: value.name }).title}
                    label="share title"
                    maxLength={100}
                    onCommit={(next) => change('embedTitle', next === shareText({ name: value.name }).title ? '' : next)}
                  />
                </span>
                <div className="discord-embed-description">
                  <EditablePreviewText
                    value={value.embedDescription}
                    fallback={shareText({ name: value.name }).description}
                    label="share description"
                    maxLength={300}
                    onCommit={(next) => change('embedDescription', next === shareText({ name: value.name }).description ? '' : next)}
                  />
                </div>
                {(value.logo || value.bannerLogo) && (
                  <img className="discord-embed-image" src={value.logo || value.bannerLogo} alt={value.name + ' logo'} />
                )}
              </div>
              <div className="discord-component-row">
                <a className="discord-subscribe" href="/" target="_blank" rel="noreferrer">
                  Subscribe
                </a>
              </div>
            </div>
          </div>
        </div>
      </fieldset>
      {showSaveBar && (
        <div className="branding-actions branding-save-bar" role="region" aria-label="Unsaved branding changes">
          {message && <p role="status">{message}</p>}
          <span className="branding-save-bar-text">
            <span className="branding-save-bar-dot" aria-hidden="true" />
            Unsaved changes
          </span>
          <button type="button" className="branding-revert" disabled={busy} onClick={revertChanges}>
            Revert changes
          </button>
          {dirty && (
            <button className="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save branding'}
            </button>
          )}
        </div>
      )}
      {notice && !showSaveBar && (
        <div className="branding-saved-notice" role="status">{notice}</div>
      )}
    </form>
  );
}
