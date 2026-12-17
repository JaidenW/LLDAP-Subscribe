import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const skipDirs = new Set(['node_modules', '.git', 'dist', 'data', 'public']);
const textExt = /\.(ts|tsx|js|mjs|css|html|md|json|ya?ml|toml|py|ps1|txt|example)$/i;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (textExt.test(name) || name === 'Dockerfile' || name.startsWith('.'))
      out.push(path);
  }
  return out;
}

// The pre-rename site name may only survive in the soft-migration module,
// the tests that exercise its fallbacks, and the upgrade note in the docs.
// Everywhere else the generic names are the only ones written or read.
const allowed = new Set([
  'server/legacyNames.mjs',
  'tests/no-hardcoded-branding.test.mjs',
  'tests/legacy-names.test.mjs',
  // Integration test that boots the app on legacy environment variables.
  'tests/cutover.test.mjs',
  'docs/setup.md',
]);

test('no hard-coded legacy branding outside the migration module', () => {
  const offenders = [];
  for (const path of walk(root)) {
    const rel = relative(root, path).replaceAll('\\', '/');
    if (allowed.has(rel)) continue;
    const lines = readFileSync(path, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/slothflix/i.test(line))
        offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, []);
});
