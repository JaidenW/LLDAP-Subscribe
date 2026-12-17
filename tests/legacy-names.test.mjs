import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ADJUSTMENT_METADATA,
  CHECKOUT_COOKIE,
  LEGACY_ADJUSTMENT_METADATA,
  LEGACY_CHECKOUT_COOKIE,
  LEGACY_ENV,
  LEGACY_PORTAL_TARGET_METADATA,
  LEGACY_PRICE_LOOKUP_PREFIX,
  PORTAL_TARGET_METADATA,
  PRICE_LOOKUP_PREFIX,
  cookieValue,
  envWithLegacy,
  legacySessionCookie,
  metadataValue,
  sessionCookie,
} from '../server/legacyNames.mjs';

test('environment variables prefer the generic name and fall back to legacy', () => {
  for (const [name, legacy] of Object.entries(LEGACY_ENV)) {
    assert.equal(envWithLegacy(name, { [legacy]: 'old' }), 'old');
    assert.equal(
      envWithLegacy(name, { [name]: 'new', [legacy]: 'old' }),
      'new',
    );
    assert.equal(envWithLegacy(name, {}), undefined);
  }
});

test('cookies are written under generic names and legacy ones still read', () => {
  assert.equal(sessionCookie('member'), 'lldap_subscribe_member');
  assert.equal(legacySessionCookie('member'), 'slothflix_member');
  assert.equal(CHECKOUT_COOKIE, 'lldap_subscribe_checkout');
  assert.equal(LEGACY_CHECKOUT_COOKIE, 'slothflix_checkout');

  const names = [sessionCookie('admin'), legacySessionCookie('admin')];
  assert.equal(cookieValue('slothflix_admin=old-token', names), 'old-token');
  assert.equal(
    cookieValue('slothflix_admin=old; lldap_subscribe_admin=new', names),
    'new',
  );
  assert.equal(cookieValue('other=1', names), undefined);
  assert.equal(cookieValue('', names), undefined);
  assert.equal(cookieValue(undefined, names), undefined);
});

test('Stripe metadata and price keys use generic names with legacy reads', () => {
  assert.equal(PORTAL_TARGET_METADATA, 'lldapSubscribeTarget');
  assert.equal(ADJUSTMENT_METADATA, 'lldap_subscribe_adjustment');
  assert.equal(PRICE_LOOKUP_PREFIX, 'lldap_subscribe');
  assert.equal(
    metadataValue(
      { [LEGACY_PORTAL_TARGET_METADATA]: 'price_old' },
      PORTAL_TARGET_METADATA,
      LEGACY_PORTAL_TARGET_METADATA,
    ),
    'price_old',
  );
  assert.equal(
    metadataValue(
      {
        [ADJUSTMENT_METADATA]: 'new',
        [LEGACY_ADJUSTMENT_METADATA]: 'old',
      },
      ADJUSTMENT_METADATA,
      LEGACY_ADJUSTMENT_METADATA,
    ),
    'new',
  );
  assert.equal(metadataValue(undefined, ADJUSTMENT_METADATA, LEGACY_ADJUSTMENT_METADATA), undefined);
  assert.ok(LEGACY_PRICE_LOOKUP_PREFIX.length > 0);
});

test('call sites write generic names and only read the legacy ones', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const sessions = read('../server/sessions.ts');
  assert.match(sessions, /res\.cookie\(sessionCookie\(scope\)/);
  assert.match(sessions, /clearCookie\(legacySessionCookie\(scope\)/);
  const signup = read('../server/signup.ts');
  assert.match(signup, /res\.cookie\(CHECKOUT_COOKIE/);
  assert.match(signup, /clearCookie\(LEGACY_CHECKOUT_COOKIE/);
  const adjustments = read('../server/adjustments.ts');
  assert.match(adjustments, /\[ADJUSTMENT_METADATA\]: id/);
  assert.match(adjustments, /\[LEGACY_ADJUSTMENT_METADATA\]: ''/);
  const stripe = read('../server/stripe.ts');
  assert.match(stripe, /lookup_keys: \[key, legacyKey\]/);
  assert.match(stripe, /\[PORTAL_TARGET_METADATA\]: price\.id/);
});
