import { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Eye,
  EyeOff,
  LibraryBig,
  LoaderCircle,
  MessageCircle,
  Ticket,
  TvMinimalPlay,
  UserRoundPlus,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import type { UserAccount, PublicConfig } from '../types';
import { hasPlanPrice, type Plan } from '../plans';
import { formatLibrarySize } from '../memberApps';
import { ContinueButton, PlanPicker } from './PlanPicker';

export type Mode = 'legacy' | 'login' | 'setup' | 'recover' | 'reset';

export function SalesLanding({
  config,
  selected,
  onSelect,
  mode,
  setMode,
  onLoginSuccess,
}: {
  config: PublicConfig | null;
  selected: Plan;
  onSelect: (plan: Plan) => void;
  mode: Mode | null;
  setMode: (mode: Mode | null) => void;
  onLoginSuccess: (user: UserAccount) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<{
    email: string;
    username: string;
  } | null>(null);
  const [checkoutError, setCheckoutError] = useState('');
  const [checking, setChecking] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [noticeError, setNoticeError] = useState(false);
  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get('setup');
    if(new URLSearchParams(location.search).get('legacy')==='register'){setMode('legacy');history.replaceState(null,'',location.pathname);}
    if (token) {
      history.replaceState(null, '', location.pathname + location.search);
      setChecking(true);
      setMode('setup');
    }
    let mounted = true;
    (async () => {
      try {
        const res = await fetch(
          token ? '/api/signup/exchange' : '/api/signup/status',
          token
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token }),
              }
            : {},
        );
        const data = await res.json();
        if (!mounted) return;
        if (data.email) {
          setSetup(data);
          setMode('setup');
        } else if (token) { setNoticeError(true); setNotice(data.error || 'Request a new setup link.'); }
      } catch {
        if (mounted && token) {
          setNoticeError(true);
          setNotice('Could not open this link. Request a new one below.');
        }
      } finally {
        if (mounted) setChecking(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [setMode]);

  useEffect(() => {
    if (mode && !dialog.current?.open) dialog.current?.showModal();
    if (!mode) dialog.current?.close();
  }, [mode]);

  function open(next: Mode | null) {
    setNotice('');
    setNoticeError(false);
    setShowPassword(false);
    setCapsLock(false);
    setMode(next);
  }

  async function submit(e: React.FormEvent<HTMLFormElement>, checkout = false) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    const endpoint = checkout
      ? '/api/signup/checkout'
      : mode === 'legacy' ? '/api/signup/legacy' : mode === 'login'
        ? '/api/user/login'
        : mode === 'reset'
          ? '/api/user/request-reset-password'
          : mode === 'recover'
            ? '/api/signup/recover'
            : '/api/signup/finish';
    setBusy(true);
    const message = checkout ? setCheckoutError : setNotice;
    if (!checkout) setNoticeError(false);
    message('');
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(checkout ? { ...values, plan: selected } : values),
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        if (mode === 'setup' && !checkout) {
          if (res.status === 410) { setSetup(null); setMode('recover'); }
          if (res.status >= 500) throw new Error('Your payment is saved. Please try creating your account again shortly.');
        }
        throw new Error(data.error || 'Please try again.');
      }
      if (checkout) {
        location.assign(data.url);
        return;
      }
      if(mode==='legacy'){setSetup(data);setMode('setup');return;}
      if (data.user) {
        open(null);
        onLoginSuccess(data.user);
        return;
      }
      setNoticeError(false);
      setNotice(
        mode === 'reset'
          ? 'Check your email for your password reset link.'
          : 'If a paid membership is waiting, check your email for a setup link.',
      );
    } catch (err) {
      if (!checkout) setNoticeError(true);
      message(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  // Prominent library size from the winning scan-priority source (the
  // server sends only that one; sources often mirror the same library,
  // so totals are never summed across them).
  const libraryStats = (config?.libraryStats || []).filter(entry => entry.totalBytes > 0);
  const winningLibrary = libraryStats[0] || null;
  // Split "12.4 TB" so the banner can set the unit smaller than the number.
  const [librarySizeValue, librarySizeUnit] = winningLibrary
    ? formatLibrarySize(winningLibrary.totalBytes).split(' ')
    : ['', ''];

  return (
    <>
      <section className="poster">
        {config?.branding?.heroMedia &&
        !['mp4', 'webm'].includes(config.branding.heroMedia) ? (
          <img
            className="poster-art poster-art-image"
            src="/api/branding/hero-media"
            alt=""
            aria-hidden="true"
          />
        ) : (
        <video
          className="poster-art"
          src={config?.branding?.heroMedia ? '/api/branding/hero-media' : '/dusk.mp4'}
          onLoadedMetadata={event => {event.currentTarget.defaultPlaybackRate=1;event.currentTarget.playbackRate=1;}}
          poster="/dusk.webp"
          autoPlay
          muted
          loop
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          aria-hidden="true"
          tabIndex={-1}
        />
        )}
        <div className="shell poster-inner">
          <h1 className={config?.branding?.bannerLogo ? 'poster-image-heading' : undefined}>{config?.branding?.bannerLogo
            ? <img className="banner-logo" src={config.branding.bannerLogo} alt={config.branding.bannerAlt || config.branding.bannerText || config.branding.name}/>
            : config?.branding?.bannerText || 'LLDAP-Subscribe'}</h1>
          {(config?.branding?.tagline ?? 'Membership') && <div className="poster-sub"><i />{config?.branding?.tagline ?? 'Membership'}<i /></div>}
          {config?.discordInviteUrl && <a className="poster-discord" href={config.discordInviteUrl} target="_blank" rel="noreferrer"><MessageCircle size={16} aria-hidden="true" />Join our Discord<ChevronRight size={14} aria-hidden="true" /></a>}
        </div>
      </section>
      <section className="membership-guide" aria-label="How membership works">
        <ol className="shell guide-steps">
          {[
            { title: 'Subscribe', Icon: Ticket },
            { title: 'Create your account', Icon: UserRoundPlus },
            { title: 'Get streaming', Icon: TvMinimalPlay },
          ].map(({ title, Icon }, index) => (
            <li key={title}>
              <span className="guide-symbol">
                <Icon aria-hidden="true" />
              </span>
              <span>{title}</span>
              {index < 2 && (
                <ChevronRight className="guide-next" aria-hidden="true" />
              )}
            </li>
          ))}
        </ol>
      </section>
      <form className="shell booking" onSubmit={(e) => submit(e, true)}>
        <h2>Choose your billing cycle</h2>
        <p>Cancel anytime in your account.</p>
        <PlanPicker selected={selected} onSelect={onSelect} config={config} />
        <div className="checkout-panel">
          <label className="checkout-email">
            Email
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              maxLength={254}
            />
          </label>
          <div className="booking-action">
            <ContinueButton disabled={busy || !hasPlanPrice(config, selected)}>
              {busy ? 'Please wait…' : 'Continue to checkout'}
            </ContinueButton>
          </div>
        </div>
        {checkoutError && <p role="alert">{checkoutError}</p>}
        <div className="booking-alt">
          <button
            className="text-link"
            type="button"
            onClick={() => open(setup ? 'setup' : 'recover')}
          >
            Already paid? Finish setup
          </button>
        </div>
      </form>
      {winningLibrary && (
        <section className="shell library-banner-section" aria-label="Library">
          <div className="library-banner">
            <div className="library-banner-eyebrow">
              <span className="library-banner-line" aria-hidden="true" />
              <span className="library-banner-heading">
                <span className="library-banner-chip" aria-hidden="true">
                  <LibraryBig size={17} strokeWidth={1.75} />
                </span>
                <span className="library-banner-label">Library</span>
              </span>
              <span className="library-banner-line" aria-hidden="true" />
            </div>
            <div className="library-banner-stats">
              {winningLibrary.itemCount > 0 && (
                <>
                  <div className="library-banner-block">
                    <span className="library-banner-value">{winningLibrary.itemCount.toLocaleString('en-CA')}</span>
                    <span className="library-banner-stat-label">{winningLibrary.itemCount === 1 ? 'Title' : 'Titles'}</span>
                  </div>
                  <span className="library-banner-divider" aria-hidden="true" />
                </>
              )}
              <div className="library-banner-block">
                <span className="library-banner-value">
                  {winningLibrary.estimated && <span className="library-banner-approx">≈</span>}
                  {librarySizeValue}
                  <span className="library-banner-unit">{librarySizeUnit}</span>
                </span>
                <span className="library-banner-stat-label">Size</span>
              </div>
            </div>
          </div>
        </section>
      )}
      <dialog
        ref={dialog}
        className="auth-dialog"
        aria-labelledby="auth-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else open(null);
        }}
        onClick={(e) => {
          if (e.target === dialog.current && !busy) open(null);
        }}
      >
        <div className={'dialog-body auth-card-member' + (notice && noticeError ? ' auth-shake' : '')}>
          <button
            type="button"
            className="close-dialog"
            aria-label="Close"
            disabled={busy}
            onClick={() => open(null)}
          >
            <X size={20} />
          </button>
          <div className="auth-brand">
            <BrandMark branding={config?.branding} />
          </div>
          <h2 id="auth-title" className="auth-title">
            {mode === 'legacy' ? 'Register with Discord' : mode === 'setup'
              ? 'Create your account'
              : mode === 'recover'
                ? 'Finish account setup'
                : mode === 'reset'
                  ? 'Reset password'
                  : 'Sign in'}
          </h2>
          <p className="auth-subtitle">
            {mode === 'legacy'
              ? 'Link your existing membership to a new account.'
              : mode === 'setup'
                ? 'One last step and your membership is ready.'
                : mode === 'recover'
                  ? 'We will email you a fresh setup link.'
                  : mode === 'reset'
                    ? 'We will email you a password reset link.'
                    : 'Sign in to manage your membership.'}
          </p>
          {mode === 'setup' && (
            <p className="auth-setup-note">
              {checking
                ? 'Confirming your checkout…'
                : setup
                  ? 'Membership · ' + setup.email
                  : ''}
            </p>
          )}
          <form key={mode} className="stack" onSubmit={(e) => submit(e)}>
            {(mode === 'recover' || mode==='legacy') && (
              <label>
                {mode==='legacy'?'Account email':'Checkout email'}
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  required
                />
              </label>
            )}
            {(mode === 'login' || mode === 'reset') && (
              <label>
                Username or email
                <input
                  name="usernameOrEmail"
                  autoComplete="username"
                  autoFocus
                  required
                />
              </label>
            )}
            {mode === 'setup' && setup && (
              <label>
                Username
                <input
                  name="username"
                  autoComplete="username"
                  required
                  maxLength={64}
                  defaultValue={setup.username}
                />
              </label>
            )}
            {(mode === 'login' || (mode === 'setup' && setup)) && (
              <label>
                {mode === 'setup' ? 'Choose a password' : 'Password'}
                <span className="auth-password">
                  <input
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={
                      mode === 'setup' ? 'new-password' : 'current-password'
                    }
                    minLength={mode === 'setup' ? 8 : undefined}
                    maxLength={mode === 'setup' ? 256 : undefined}
                    required
                    onKeyDown={(e) =>
                      setCapsLock(e.getModifierState?.('CapsLock') ?? false)
                    }
                    onKeyUp={(e) =>
                      setCapsLock(e.getModifierState?.('CapsLock') ?? false)
                    }
                    onBlur={() => setCapsLock(false)}
                  />
                  <button
                    type="button"
                    className="auth-eye"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    disabled={busy}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
                {capsLock && <span className="auth-caps">Caps Lock is on</span>}
              </label>
            )}
            {notice && (
              <p className={noticeError ? 'auth-error' : 'auth-notice'} role={noticeError ? 'alert' : 'status'}>
                {notice}
              </p>
            )}
            {(mode !== 'setup' || setup) && (
              <ContinueButton disabled={busy}>
                {busy ? (
                  <>
                    <LoaderCircle className="auth-spinner" size={16} aria-hidden="true" />
                    Please wait…
                  </>
                )
                  : mode === 'setup'
                    ? 'Create account'
                    : mode === 'reset'
                      ? 'Email reset link'
                      : mode === 'recover'
                        ? 'Email setup link'
                        : mode==='legacy'?'Continue':'Sign in'}
              </ContinueButton>
            )}
          </form>
          {mode === 'login' && (
            <button
              className="text-link switch-mode"
              onClick={() => open('reset')}
            >
              Forgot password?
            </button>
          )}
          {mode === 'setup' && !checking && !setup && (
            <button
              className="text-link switch-mode"
              onClick={() => open('recover')}
            >
              Request a fresh setup link
            </button>
          )}
          {mode !== 'login' && (
            <button
              className="text-link switch-mode"
              disabled={busy}
              onClick={() => open('login')}
            >
              Back to sign in
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
