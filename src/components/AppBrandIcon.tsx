import type { MemberAppId } from '../memberApps';

// Actual Emby / Jellyfin / Plex brand marks, bundled locally as inline SVG
// paths (Simple Icons, CC0; Plex via CoreUI Brands, CC0). No hotlinking.
// Brand names and marks remain trademarks of their respective owners.
const paths: Record<MemberAppId, { viewBox: string; color: string; d: string }> = {
  emby: {
    viewBox: '0 0 24 24',
    color: '#52B54B',
    d: 'M11.041 0c-.007 0-1.456 1.43-3.219 3.176L4.615 6.352l.512.513.512.512-2.819 2.791L0 12.961l1.83 1.848c1.006 1.016 2.438 2.46 3.182 3.209l1.351 1.359.508-.496c.28-.273.515-.498.524-.498.008 0 1.266 1.264 2.794 2.808L12.97 24l.187-.182c.23-.225 5.007-4.95 5.717-5.656l.52-.516-.502-.513c-.276-.282-.5-.52-.496-.53.003-.009 1.264-1.26 2.802-2.783 1.538-1.522 2.8-2.776 2.803-2.785.005-.012-3.617-3.684-6.107-6.193L17.65 4.6l-.505.505c-.279.278-.517.501-.53.497-.013-.005-1.27-1.267-2.793-2.805A449.655 449.655 0 0011.041 0zM9.223 7.367c.091.038 7.951 4.608 7.957 4.627.003.013-1.781 1.056-3.965 2.32a999.898 999.898 0 01-3.996 2.307c-.019.006-.026-1.266-.026-4.629 0-3.7.007-4.634.03-4.625Z',
  },
  jellyfin: {
    viewBox: '0 0 24 24',
    color: '#00A4DC',
    d: 'M12 .002C8.826.002-1.398 18.537.16 21.666c1.56 3.129 22.14 3.094 23.682 0S15.177 0 12 0zm7.76 18.949c-1.008 2.028-14.493 2.05-15.514 0C3.224 16.9 9.92 4.755 12.003 4.755c2.081 0 8.77 12.166 7.759 14.196zM12 9.198c-1.054 0-4.446 6.15-3.93 7.189c.518 1.04 7.348 1.027 7.86 0c.511-1.027-2.874-7.19-3.93-7.19z',
  },
  plex: {
    viewBox: '0 0 32 32',
    color: '#E5A00D',
    d: 'M15.527 0H6.24l10.239 16L6.24 32h9.287L25.76 16z',
  },
};

export function AppBrandIcon({ id, size = 20, label, className }: {
  id: MemberAppId;
  size?: number;
  // Accessible name when the icon stands alone; omit when the app name is
  // already adjacent text (icon is then decorative).
  label?: string;
  className?: string;
}) {
  const icon = paths[id];
  if (!icon) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox={icon.viewBox}
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {label && <title>{label}</title>}
      <path fill={icon.color} d={icon.d} />
    </svg>
  );
}
