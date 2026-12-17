export type IntegrationId = 'lldap' | 'stripe' | 'discord';

// Bundled inline brand marks (no hotlinking). Stripe/Discord use their
// brand colours; LLDAP has no simple-icons mark, so it gets a directory
// node glyph in a matching blue. Marks remain trademarks of their owners.
export const integrationBrandColors: Record<IntegrationId, string> = {
  lldap: '#5b8cff',
  stripe: '#635bff',
  discord: '#5865f2',
};

const discordPath =
  'M20.317 4.37a19.791 19.791 0 00-4.885-1.515.074.074 0 00-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 00-5.487 0 12.64 12.64 0 00-.617-1.25.077.077 0 00-.079-.037A19.736 19.736 0 003.677 4.37a.07.07 0 00-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 00.031.057 19.9 19.9 0 005.993 3.03.078.078 0 00.084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 00-.041-.106 13.107 13.107 0 01-1.872-.892.077.077 0 01-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 01.078-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 01.078.01c.12.099.246.198.373.292a.077.077 0 01-.006.127 12.3 12.3 0 01-1.873.892.077.077 0 00-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 00.084.028 19.84 19.84 0 006.002-3.03.077.077 0 00.032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 00-.031-.03zM8.02 15.33c-1.182 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z';

export function IntegrationBrandIcon({ id, size = 20 }: { id: IntegrationId; size?: number }) {
  const color = integrationBrandColors[id];
  if (id === 'discord') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path fill={color} d={discordPath} />
      </svg>
    );
  }
  if (id === 'stripe') {
    // Stripe's mark is a slanted bold S.
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <text x="12" y="18.5" textAnchor="middle" fontSize="19" fontWeight="800" fontStyle="italic" fill={color} fontFamily="system-ui, sans-serif">S</text>
      </svg>
    );
  }
  // LLDAP: directory nodes.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.9" strokeLinecap="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="5" r="2.6" fill={color} stroke="none" />
      <circle cx="5" cy="19" r="2.6" fill={color} stroke="none" />
      <circle cx="19" cy="19" r="2.6" fill={color} stroke="none" />
      <path d="M12 7.6v3.9M12 11.5 6.4 16.8M12 11.5l5.6 5.3" />
    </svg>
  );
}
