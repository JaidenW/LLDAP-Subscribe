import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { LEGACY_ENV } from '../server/legacyNames.mjs';

test('admin-set recovery password overrides the setup default', (t) => {
  const directory = mkdtempSync(resolve('.membership-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    APP_URL: 'http://localhost',
    LLDAP_SUBSCRIBE_DATA_DIR: directory,
    LLDAP_SUBSCRIBE_SETUP_PASSWORD: 'setup-default-pass',
  };
  delete env.LLDAP_SUBSCRIBE_SETUP_PASSWORD_FILE;
  for (const key of Object.values(LEGACY_ENV)) delete env[key];
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    const { storage } = await import('./server/storage.ts');
    const { createApp } = await import('./server.ts');
    const { setRecoveryPassword, safeSettings } = await import('./server/adminAccess.ts');

    // Validation follows the member-password length rule.
    assert.throws(() => setRecoveryPassword('short'), /between 8 and 256/);
    assert.throws(() => setRecoveryPassword('x'.repeat(257)), /between 8 and 256/);
    assert.throws(() => setRecoveryPassword(undefined), /between 8 and 256/);

    setRecoveryPassword('custom-recovery-pass');
    const stored = storage.getSettings().bootstrapAdmin;
    assert.match(stored.recoveryPasswordHash, /^scrypt\\$/);
    assert.ok(!JSON.stringify(storage.getSettings()).includes('custom-recovery-pass'));
    assert.equal(safeSettings().bootstrapAdmin.hasRecoveryPassword, true);
    assert.ok(!JSON.stringify(safeSettings()).includes(stored.recoveryPasswordHash));

    const app = await createApp();
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const unlock = password => fetch(base + '/api/admin/setup/unlock', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    try {
      // The setup default no longer works; the custom recovery password does.
      assert.equal((await unlock('setup-default-pass')).status, 401);
      assert.equal((await unlock('custom-recovery-pass')).status, 200);
      // Setting it requires an admin session.
      const denied = await fetch(base + '/api/admin/recovery-password', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'another-recovery-pass', confirmPassword: 'another-recovery-pass' }),
      });
      assert.equal(denied.status, 401);
      // Rotating it kills the previous recovery password too.
      setRecoveryPassword('rotated-recovery-pass');
      assert.equal((await unlock('custom-recovery-pass')).status, 401);
      assert.equal((await unlock('rotated-recovery-pass')).status, 200);
      console.log('passed');
    } finally { await new Promise(resolve => server.close(resolve)); }
  `], { env, encoding: 'utf8', timeout: 30000 });
  assert.match(output, /passed/);
});

test('credentials tab and scan toast render the new controls', () => {
  const panel = readFileSync(new URL('../src/components/AdminPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /New recovery password/);
  assert.match(panel, /Confirm recovery password/);
  assert.match(panel, /Set recovery password/);
  assert.match(panel, /\/api\/admin\/recovery-password/);
  // Host recovery command sits on its own line in a code block with a copy button.
  assert.match(panel, /const recoverCommand = 'docker compose exec \[your-container-name\] node server\/recover\.mjs';/);
  assert.match(panel, /<pre[^>]*><code>\{recoverCommand\}<\/code><\/pre>/);
  assert.match(panel, /onClick=\{copyRecoverCommand\}/);
  assert.match(panel, /navigator\.clipboard\.writeText\(recoverCommand\)/);
  assert.match(panel, /copiedRecoverCommand \? 'Copied!' : 'Copy'/);
  assert.doesNotMatch(panel, /run <code>docker compose exec/);
  const css = readFileSync(new URL('../src/components/member-apps.css', import.meta.url), 'utf8');
  assert.match(css, /\.library-scan-toast \{[^}]*bottom: calc\(76px/);
  // Solid professional surface: no glass blur or gradient in the toast.
  assert.doesNotMatch(css.slice(css.indexOf('/* ---- Floating library scan toast')), /backdrop-filter|linear-gradient/);
});

test('member apps use bundled brand icons, not generic glyphs', () => {
  const icon = readFileSync(new URL('../src/components/AppBrandIcon.tsx', import.meta.url), 'utf8');
  for (const id of ['emby', 'jellyfin', 'plex']) assert.match(icon, new RegExp(id + ': \\{'));
  assert.doesNotMatch(icon, /https?:\/\//);
  // Brand icons are required in admin Member Apps and the member portal.
  for (const file of ['MemberAppsSettings.tsx', 'MemberApps.tsx']) {
    const source = readFileSync(new URL('../src/components/' + file, import.meta.url), 'utf8');
    assert.match(source, /AppBrandIcon/, file);
  }
  // Homepage deliberately does not name the source app (2026-12-17): the
  // library banner is generic — LibraryBig chip + "Library" label — with
  // no per-app brand icon.
  const landing = readFileSync(new URL('../src/components/SalesLanding.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(landing, /AppBrandIcon/);
  assert.match(landing, /LibraryBig/);
  assert.match(landing, /library-banner-label">Library</);
});
