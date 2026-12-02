import { useState } from 'react';
import { defaultBranding, shareText, type Branding } from '../branding';
import { BrandMark } from './BrandMark';

export function BrandingSettings({
  initial,
  onSaved,
}: {
  initial?: Branding;
  onSaved: () => Promise<void>;
}) {
  const [value, setValue] = useState({ ...defaultBranding, ...initial });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const change = (key: keyof Branding, v: string) => {
    setValue((current) => ({ ...current, [key]: v }));
    setMessage('');
  };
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
  function imageField(key: 'logo' | 'bannerLogo' | 'favicon', label: string) {
    return (
      <div className="branding-upload">
        <label>
          {label}
          <input
            type="file"
            accept={
              key === 'favicon'
                ? 'image/png,image/jpeg,image/webp,.ico'
                : 'image/png,image/jpeg,image/webp'
            }
            disabled={busy}
            onChange={(e) => {
              void upload(key, e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        {value[key] && (
          <>
            <img src={value[key]} alt={label + ' preview'} />
            <button type="button" onClick={() => change(key, '')}>
              Remove image
            </button>
          </>
        )}
      </div>
    );
  }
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
          await onSaved();
          setMessage('Branding saved.');
        } catch (error) {
          setMessage((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Branding</h3>
      <label>
        Site name
        <input
          required
          maxLength={80}
          value={value.name}
          onChange={(e) => change('name', e.target.value)}
        />
      </label>
      <fieldset disabled={busy}>
        <legend>Navigation logo</legend>
        <label>
          Logo mode
          <select
            value={value.mode}
            onChange={(e) => change('mode', e.target.value)}
          >
            <option value="text">Text</option>
            <option value="image">Image</option>
          </select>
        </label>
        {value.mode === 'text' ? (
          <label>
            Brand icon
            <select
              value={value.icon}
              onChange={(e) => change('icon', e.target.value)}
            >
              {[
                'aperture',
                'play',
                'film',
                'tv',
                'moon',
                'sparkles',
                'none',
              ].map((icon) => (
                <option key={icon} value={icon}>
                  {icon}
                </option>
              ))}
            </select>
          </label>
        ) : (
          imageField('logo', 'Navigation logo image')
        )}
        <div className="brand branding-preview">
          <BrandMark branding={value} />
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Banner logo</legend>
        <label>
          Banner logo mode
          <select
            value={value.bannerMode}
            onChange={(e) => change('bannerMode', e.target.value)}
          >
            <option value="text">Text</option>
            <option value="image">Image</option>
          </select>
        </label>
        <label>
          {value.bannerMode === 'text'
            ? 'Banner text'
            : 'Banner image description'}
          <input
            required
            maxLength={120}
            value={value.bannerText}
            onChange={(e) => change('bannerText', e.target.value)}
          />
        </label>
        {value.bannerMode === 'image' &&
          imageField('bannerLogo', 'Banner logo image')}
        <label>
          Tagline
          <input
            maxLength={200}
            value={value.tagline}
            onChange={(e) => change('tagline', e.target.value)}
          />
        </label>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Favicon</legend>
        {imageField('favicon', 'Favicon or source image')}
        <p>
          PNG, JPEG and WebP uploads become a 64 × 64 PNG favicon. ICO files can
          be used directly.
        </p>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Discord &amp; link preview</legend>
        <label>Embed title
          <input maxLength={100} value={value.embedTitle} placeholder={shareText({ name: value.name }).title} onChange={e => change('embedTitle', e.target.value)} />
        </label>
        <label>Embed description
          <textarea rows={3} maxLength={300} value={value.embedDescription} placeholder={shareText({ name: value.name }).description} onChange={e => change('embedDescription', e.target.value)} />
        </label>
        <small>Leave blank to use the site name and default description. The preview uses your favicon and navigation logo (or banner logo), with a link to your website.</small>
        <div className="share-preview">
          <div className="share-preview-heading">{value.favicon && <img className="share-preview-icon" src={value.favicon} alt="" />}<span>{value.name}</span></div>
          <strong>{shareText(value).title}</strong><p>{shareText(value).description}</p>
          {(value.mode === 'image' && value.logo || value.bannerMode === 'image' && value.bannerLogo) && <img className="share-preview-logo" src={value.mode === 'image' && value.logo || value.bannerLogo} alt={value.name + ' logo'} />}
          <span className="share-preview-button">Visit website ↗</span>
        </div>
      </fieldset>
      {message && <p role="status">{message}</p>}
      <button className="primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save branding'}
      </button>
    </form>
  );
}
