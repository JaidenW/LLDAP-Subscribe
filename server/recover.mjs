import { randomBytes, scryptSync } from 'node:crypto';
import { writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envWithLegacy } from './legacyNames.mjs';
const dir =
  envWithLegacy('LLDAP_SUBSCRIBE_DATA_DIR') ||
  fileURLToPath(new URL('../data/', import.meta.url));
const token = randomBytes(24).toString('base64url');
const salt = randomBytes(16).toString('hex');
const target = path.join(dir, 'recovery-token');
const temp = path.join(dir, 'recovery-' + salt);
writeFileSync(
  temp,
  JSON.stringify({
    expires: Date.now() + 600000,
    hash: ['scrypt', salt, scryptSync(token, salt, 64).toString('hex')].join(
      '$',
    ),
  }),
  { mode: 0o600 },
);
renameSync(temp, target);
console.log('One-use recovery password (10 minutes):', token);
