import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { LEGACY_ENV } from '../server/legacyNames.mjs';

test('explicit setup passwords work without changing initialized or legacy-default behavior', (t) => {
  const directory = mkdtempSync(resolve('.membership-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  function check(supplied, expected, seedLegacy = false) {
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      APP_URL: 'http://localhost',
      LLDAP_SUBSCRIBE_DATA_DIR: directory,
    };
    for (const key of [
      'LLDAP_SUBSCRIBE_SETUP_PASSWORD', 'LLDAP_SUBSCRIBE_SETUP_PASSWORD_FILE',
      ...Object.values(LEGACY_ENV),
    ]) delete env[key];
    if (supplied) env.LLDAP_SUBSCRIBE_SETUP_PASSWORD = supplied;
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { existsSync, readFileSync } from 'node:fs';
      import { join } from 'node:path';
      const { storage } = await import('./server/storage.ts');
      if (${seedLegacy}) storage.updateSettings({ bootstrapAdmin: { username: 'admin', passwordHash: 'admin123' } });
      const { createApp } = await import('./server.ts');
      const secretPath = join(process.env.LLDAP_SUBSCRIBE_DATA_DIR, 'setup-password');
      const expected = ${JSON.stringify(expected)};
      const password = expected || readFileSync(secretPath, 'utf8');
      if (!expected) assert.notEqual(password, 'admin123');
      else assert.equal(existsSync(secretPath), false);
      assert.match(storage.getSettings().bootstrapAdmin.passwordHash, /^scrypt\\$/);
      const app = await createApp();
      const server = app.listen(0, '127.0.0.1');
      await new Promise(resolve => server.once('listening', resolve));
      try {
        const unlock = password => fetch('http://127.0.0.1:' + server.address().port + '/api/admin/setup/unlock', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
        });
        assert.equal((await unlock('wrong-password')).status, 401);
        assert.equal((await unlock(password)).status, 200);
        console.log('passed');
      } finally { await new Promise(resolve => server.close(resolve)); }
    `], { env, encoding: 'utf8', timeout: 15000 });
    assert.match(output, /passed/);
  }
  check('admin123', 'admin123');
  check('replacement-password', 'admin123');
  check(undefined, undefined, true);
});
