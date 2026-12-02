import { readFile, readdir, lstat } from 'node:fs/promises';
import path from 'node:path';

export const rootFiles = [
  '.dockerignore',
  '.env.example',
  '.gitignore',
  'Dockerfile',
  'LICENSE',
  'README.md',
  'compose.yaml',
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'server.ts',
];
export const trees = {
  src: ['.ts', '.tsx', '.css'],
  server: ['.ts', '.mjs'],
  tests: ['.mjs'],
  scripts: ['.mjs', '.ps1'],
  docs: ['.md', '.png', '.jpg', '.jpeg', '.webp'],
};
export const assets = [
  'public/dusk.mp4',
  'public/dusk.webp',
  'bot/Dockerfile',
  'bot/.dockerignore',
  'bot/register.py',
  'bot/LICENSE',
];

export function releaseCompose(compose, docker, version) {
  return compose
    .replace(/^    build: .*\r?\n/gm, '')
    .replace(/\$\{LLDAP_SUBSCRIBE_IMAGE:-[^}]+\}/g, docker + ':' + version)
    .replace(/\$\{LLDAP_SUBSCRIBE_BOT_IMAGE:-[^}]+\}/g, docker + '-bot:' + version);
}

export async function filesIn(directory) {
  if (!(await lstat(directory)).isDirectory())
    throw Error('Release input must be a real directory.');
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink())
      throw Error('Symbolic link in release inputs: ' + entry.name);
    if (entry.isDirectory()) files.push(...(await filesIn(file)));
    else files.push(file);
  }
  return files;
}

export async function secretScanner(project) {
  const privateValues = new Set();
  function collect(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (
        typeof item === 'string' &&
        item.length >= 8 &&
        item !== 'admin123' &&
        /password|secret|token|api.?key/i.test(key)
      )
        privateValues.add(item);
      else if (typeof item === 'object') collect(item);
    }
  }
  for (const [key, value] of Object.entries(process.env))
    if (value?.length >= 8 && /TOKEN|PASSWORD|SECRET|API_KEY/.test(key))
      privateValues.add(value);
  try {
    collect(
      JSON.parse(
        await readFile(
          path.join(project, 'data/lldap-discord-db.json'),
          'utf8',
        ),
      ),
    );
  } catch (error) {
    if (error.code !== 'ENOENT')
      throw Error('Cannot read local settings for credential comparison.');
  }
  const patterns = [
    ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
    ['Stripe key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{24,}/],
    ['Stripe webhook secret', /\bwhsec_[A-Za-z0-9]{24,}/],
    [
      'GitHub token',
      /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/,
    ],
    ['Docker token', /\bdckr_pat_[A-Za-z0-9_-]{20,}/],
    [
      'Discord token',
      /\b[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/,
    ],
    ['Resend key', /\bre_[A-Za-z0-9]{24,}/],
    ['AWS key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ];
  return (buffer, filename) => {
    const content = buffer.toString('utf8');
    if (filename === '.env.example') {
      const defaults = new Map([
        ['APP_URL', 'http://localhost:3000'],
        ['LEGACY_ROLE_SYNC', 'false'],
        ['LLDAP_SUBSCRIBE_VOLUME', 'lldap-subscribe-data'],
      ]);
      for (const line of content.split(/\r?\n/)) {
        if (!line.trim() || line.trimStart().startsWith('#')) continue;
        const assignment = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
        if (
          !assignment ||
          (assignment[2] && defaults.get(assignment[1]) !== assignment[2])
        )
          throw Error('Non-default value in .env.example. Value withheld.');
      }
    }
    for (const value of privateValues)
      if (content.includes(value))
        throw Error(
          'Private local credential in ' + filename + '. Value withheld.',
        );
    for (const [name, pattern] of patterns)
      if (pattern.test(content))
        throw Error(name + ' in ' + filename + '. Value withheld.');
  };
}
