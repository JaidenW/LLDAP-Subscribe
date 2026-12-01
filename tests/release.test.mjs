import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  secretScanner,
  filesIn,
  rootFiles,
  assets,
  releaseCompose,
} from '../scripts/release-files.mjs';

test('release Compose pulls published images with either source line ending', async () => {
  const compose = await readFile(new URL('../compose.yaml', import.meta.url), 'utf8');
  for (const newline of ['\n', '\r\n']) {
    const rendered = releaseCompose(
      compose.replace(/\r?\n/g, newline),
      'example/membership',
      '1.2.3',
    );
    assert.doesNotMatch(rendered, /^\s*build:/m);
    assert.match(rendered, /image: example\/membership:1\.2\.3/);
    assert.match(rendered, /image: example\/membership-bot:1\.2\.3/);
    assert.match(rendered, /127\.0\.0\.1:3000:3000/);
    assert.match(rendered, /lldap-subscribe-data:\/app\/data/);
  }
  const published = await readFile(new URL('../compose.release.yaml', import.meta.url), 'utf8');
  assert.doesNotMatch(published, /^\s*build:/m);
  const images = [...published.matchAll(/^\s+image: (.+)\r?$/gm)];
  assert.equal(images.length, 2);
  assert.ok(images.every(([, image]) => /^[\w./-]+:\d+\.\d+\.\d+$/.test(image.trim())));
});

test('release inputs exclude runtime data and credential scans withhold values', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lldap-release-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(path.join(directory, 'data'));
  const password = randomBytes(32).toString('hex');
  await writeFile(
    path.join(directory, 'data/lldap-discord-db.json'),
    JSON.stringify({ settings: { lldap: { adminPassword: password } } }),
  );
  const scan = await secretScanner(directory);
  assert.throws(
    () => scan(Buffer.from(password), 'leak.txt'),
    (error) => !error.message.includes(password),
  );
  for (const prefix of ['sk_' + 'live_', 'gh' + 'p_', 'dckr_' + 'pat_'])
    assert.throws(() =>
      scan(Buffer.from(prefix + 'A'.repeat(50)), 'fixture.txt'),
    );
  assert.throws(() =>
    scan(Buffer.from('DISCORD_BOT_TOKEN=unexpected'), '.env.example'),
  );
  scan(
    Buffer.from('APP_URL=http://localhost:3000\nDISCORD_BOT_TOKEN=\n'),
    '.env.example',
  );
  assert.ok(
    ![...rootFiles, ...assets].some(
      (file) =>
        file === '.env' || file.startsWith('data/') || file.startsWith('.git/'),
    ),
  );
  await mkdir(path.join(directory, 'assets'));
  await writeFile(path.join(directory, 'assets/photo.png'), 'fixture');
  assert.equal((await filesIn(path.join(directory, 'assets'))).length, 1);
  // Junctions can be created on Windows without symlink privileges.
  await symlink(
    path.join(directory, 'data'),
    path.join(directory, 'assets/private'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await assert.rejects(
    filesIn(path.join(directory, 'assets')),
    /Symbolic link/,
  );
});

test('publisher creates both image repositories and withholds the release until image checks pass', async (t) => {
  const { publishRelease } = await import('../scripts/release-publish.mjs');
  const work = await mkdtemp(path.join(tmpdir(), 'lldap-publish-test-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const source = path.join(work, 'source');
  await mkdir(source);
  await writeFile(path.join(source, 'README.md'), 'Public source');
  const commands = [],
    requests = [];
  const previous = process.env.DOCKERHUB_TOKEN;
  process.env.DOCKERHUB_TOKEN = 'publisher-fixture';
  t.after(() => {
    if (previous === undefined) delete process.env.DOCKERHUB_TOKEN;
    else process.env.DOCKERHUB_TOKEN = previous;
  });
  const execute = async (command, args, options = {}) => {
    commands.push({ command, args, options });
    assert.ok(!args.includes('publisher-fixture'));
    if (command === 'gh' && args[0] === 'api')
      return { code: 1, output: 'HTTP/2.0 404 Not Found' };
    if (command === 'gh' && args[0] === 'repo' && args[1] === 'clone')
      await mkdir(args[3]);
    if (command === 'git' && args[0] === 'diff') return { code: 1, output: '' };
    return { code: 0, output: '' };
  };
  const request = async (url, options = {}) => {
    requests.push({ url, options });
    if (url.endsWith('/auth/token'))
      return Response.json({ access_token: 'short-lived-fixture' });
    if (options.method === 'POST') return Response.json({}, { status: 201 });
    return new Response(null, { status: 404 });
  };
  await publishRelease(
    {
      github: 'JaidenW/LLDAP-Subscribe',
      docker: 'watlingj/lldap-subscribe',
      version: '0.1.0',
      platforms: 'linux/amd64,linux/arm64',
      work,
      source,
      archive: 'fixture.tar.gz',
      scan: () => {},
    },
    { run: execute, fetch: request, log: () => {} },
  );
  const created = requests
    .filter(
      (r) => r.options.method === 'POST' && r.url.endsWith('/repositories'),
    )
    .map((r) => JSON.parse(r.options.body));
  assert.deepEqual(
    created.map((r) => r.name),
    ['lldap-subscribe', 'lldap-subscribe-bot'],
  );
  assert.ok(created.every((r) => r.is_private === false));
  const pushIndex = commands.findIndex(
    (c) => c.command === 'docker' && c.args.includes('--push'),
  );
  const smokeIndex = commands.findIndex(
    (c) => c.command === 'docker' && c.args[0] === 'exec',
  );
  const releaseIndex = commands.findIndex(
    (c) => c.command === 'gh' && c.args[0] === 'release',
  );
  assert.ok(
    smokeIndex >= 0 && smokeIndex < pushIndex && pushIndex < releaseIndex,
  );
  const images = commands.filter(
    (c) => c.command === 'docker' && c.args.includes('--push'),
  );
  assert.equal(images.length, 2);
  assert.ok(images.every((c) => c.args.includes('linux/amd64,linux/arm64')));
});
