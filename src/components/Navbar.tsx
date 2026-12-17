import { BrandMark } from './BrandMark';
import { defaultBranding, type Branding } from '../branding';
import { UserRound } from 'lucide-react';

export function Brand({
  onClick,
  branding = defaultBranding,
}: {
  onClick: () => void;
  branding?: Branding;
}) {
  return (
    <button
      onClick={onClick}
      className="brand"
      aria-label={branding.name + ' home'}
    >
      <BrandMark branding={branding} />
    </button>
  );
}

export function Navbar({
  branding,
  onHome,
  onAccount,
  signedIn,
  onLogout,
}: {
  branding?: Branding;
  onHome: () => void;
  onAccount: () => void;
  signedIn: boolean;
  onLogout: () => void;
}) {
  return (
    <header className="mast">
      <div className="shell bar">
        <Brand onClick={onHome} branding={branding} />
        <nav>
          <button className="nav-account" onClick={onAccount}>
            <UserRound size={15} />
            {signedIn ? 'My account' : 'Sign in'}
          </button>
          {signedIn && (
            <button className="text-link" onClick={onLogout}>
              Sign out
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}
