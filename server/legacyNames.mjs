// Soft-migration names for the public release.
//
// This project was originally deployed under a site-specific name, so a few
// internal identifiers still carry it: environment variables, cookie names,
// Stripe metadata keys and the Stripe price lookup-key prefix. New generic
// names are written everywhere; the old names below are read-only fallbacks
// so existing deployments keep their sessions, configuration and
// memberships without any manual migration. This module is the only place
// the old names may appear (enforced by tests/no-hardcoded-branding.test.mjs,
// apart from its tests and the upgrade note in docs/setup.md). Once no
// deployment can still hold old cookies, metadata or environment variables,
// delete the fallbacks and this file.

/** Environment variables: new name -> legacy fallback name. */
export const LEGACY_ENV = {
  LLDAP_SUBSCRIBE_DATA_DIR: 'SLOTHFLIX_DATA_DIR',
  LLDAP_SUBSCRIBE_SETUP_PASSWORD: 'SLOTHFLIX_SETUP_PASSWORD',
  LLDAP_SUBSCRIBE_SETUP_PASSWORD_FILE: 'SLOTHFLIX_SETUP_PASSWORD_FILE',
  LLDAP_SUBSCRIBE_BOT_SECRET: 'SLOTHFLIX_BOT_SECRET',
};

/** Read an environment variable, falling back to its legacy name. */
export function envWithLegacy(name, env = process.env) {
  return env[name] || env[LEGACY_ENV[name]];
}

/** Session cookie name for a scope; the legacy name is read-only. */
export function sessionCookie(scope) {
  return 'lldap_subscribe_' + scope;
}
export function legacySessionCookie(scope) {
  return 'slothflix_' + scope;
}

export const CHECKOUT_COOKIE = 'lldap_subscribe_checkout';
export const LEGACY_CHECKOUT_COOKIE = 'slothflix_checkout';

/**
 * First value among `names` in a Cookie header, in order, so callers list
 * the new name before its legacy fallback. Returns undefined when absent.
 */
export function cookieValue(header, names) {
  const cookies = (header || '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  for (const name of names) {
    const prefix = name + '=';
    const found = cookies.find((part) => part.startsWith(prefix));
    if (found) return found.slice(prefix.length);
  }
  return undefined;
}

/** Stripe billing-portal configuration metadata key. */
export const PORTAL_TARGET_METADATA = 'lldapSubscribeTarget';
export const LEGACY_PORTAL_TARGET_METADATA = 'slothflixTarget';

/** Stripe subscription metadata key marking an applied adjustment batch. */
export const ADJUSTMENT_METADATA = 'lldap_subscribe_adjustment';
export const LEGACY_ADJUSTMENT_METADATA = 'slothflix_adjustment';

/** Read Stripe metadata written under either the new or the legacy key. */
export function metadataValue(metadata, key, legacyKey) {
  return metadata?.[key] ?? metadata?.[legacyKey];
}

/** Stripe price lookup-key prefix; existing prices may use the legacy one. */
export const PRICE_LOOKUP_PREFIX = 'lldap_subscribe';
export const LEGACY_PRICE_LOOKUP_PREFIX = 'slothflix';
