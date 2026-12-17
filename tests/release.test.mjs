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
    if (command === 'gh' && args[0] === 'release' && args[1] === 'view')
      return { code: 1, output: '' };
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
    (c) => c.command === 'gh' && c.args[0] === 'release' && c.args[1] === 'create',
  );
  assert.ok(
    smokeIndex >= 0 && smokeIndex < pushIndex && pushIndex < releaseIndex,
  );
  // GitHub main is committed and pushed before any image is published, and
  // the tag is pushed only after the images, before the release.
  const gitPushIndex = commands.findIndex(
    (c) => c.command === 'git' && c.args[0] === 'push' && c.args.includes('main'),
  );
  const tagIndex = commands.findIndex(
    (c) => c.command === 'git' && c.args[0] === 'tag',
  );
  assert.ok(gitPushIndex >= 0 && gitPushIndex < pushIndex);
  assert.ok(pushIndex < tagIndex && tagIndex < releaseIndex);
  const images = commands.filter(
    (c) => c.command === 'docker' && c.args.includes('--push'),
  );
  assert.equal(images.length, 2);
  assert.ok(images.every((c) => c.args.includes('linux/amd64,linux/arm64')));
});

async function publishFixture(t, execute, extra = {}) {
  const { publishRelease } = await import('../scripts/release-publish.mjs');
  const work = await mkdtemp(path.join(tmpdir(), 'lldap-publish-test-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const source = path.join(work, 'source');
  await mkdir(source);
  await writeFile(path.join(source, 'README.md'), 'Public source');
  const previous = process.env.DOCKERHUB_TOKEN;
  if (extra.envToken === false) delete process.env.DOCKERHUB_TOKEN;
  else process.env.DOCKERHUB_TOKEN = 'publisher-fixture';
  t.after(() => {
    if (previous === undefined) delete process.env.DOCKERHUB_TOKEN;
    else process.env.DOCKERHUB_TOKEN = previous;
  });
  const dockerConfigPath = path.join(work, 'docker-config.json');
  if (extra.dockerConfig !== undefined)
    await writeFile(dockerConfigPath, JSON.stringify(extra.dockerConfig));
  const request = async (url, options = {}) => {
    extra.requests?.push({ url, options });
    if (url.endsWith('/auth/token'))
      return Response.json({ access_token: 'short-lived-fixture' });
    if (options.method === 'POST') return Response.json({}, { status: 201 });
    return Response.json({});
  };
  return publishRelease(
    {
      github: 'JaidenW/LLDAP-Subscribe',
      docker: 'watlingj/lldap-subscribe',
      version: '0.2.0',
      platforms: 'linux/amd64,linux/arm64',
      work,
      source,
      archive: 'fixture.tar.gz',
      scan: () => {},
      ...extra,
    },
    { run: execute, fetch: request, log: () => {}, dockerConfigPath },
  );
}

test('publisher is idempotent when the tag and release already exist', async (t) => {
  const commands = [];
  const result = await publishFixture(t, async (command, args) => {
    commands.push({ command, args });
    if (command === 'git' && args[0] === 'ls-remote')
      return { code: 0, output: 'abc123\trefs/tags/v0.2.0' };
    return { code: 0, output: '' };
  });
  assert.equal(result.alreadyPublished, true);
  assert.ok(!commands.some((c) => c.command === 'docker'));
  assert.ok(
    !commands.some((c) => c.command === 'gh' && c.args[0] === 'release' && c.args[1] === 'create'),
  );
});

test('publisher resumes when the tag exists but the release is missing', async (t) => {
  const commands = [];
  await publishFixture(t, async (command, args) => {
    commands.push({ command, args });
    if (command === 'gh' && args[0] === 'release' && args[1] === 'view')
      return { code: 1, output: '' };
    if (command === 'git' && args[0] === 'ls-remote')
      return { code: 0, output: 'abc123\trefs/tags/v0.2.0' };
    if (command === 'git' && args[0] === 'rev-parse')
      return { code: 0, output: 'abc123' };
    if (command === 'gh' && args[0] === 'repo' && args[1] === 'clone')
      await mkdir(args[3]);
    return { code: 0, output: '' };
  });
  assert.ok(
    commands.some((c) => c.command === 'docker' && c.args.includes('--push')),
  );
  assert.ok(
    commands.some(
      (c) => c.command === 'gh' && c.args[0] === 'release' && c.args[1] === 'create',
    ),
  );
  assert.ok(!commands.some((c) => c.command === 'git' && c.args[0] === 'tag'));
  assert.ok(
    !commands.some(
      (c) => c.command === 'git' && c.args[0] === 'push' && c.args.includes('main'),
    ),
  );
});

test('publisher commits the working tree and refuses stray untracked files', async (t) => {
  const project = await mkdtemp(path.join(tmpdir(), 'lldap-project-test-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await writeFile(
    path.join(project, 'package.json'),
    JSON.stringify({ version: '0.2.0' }),
  );
  await writeFile(
    path.join(project, 'package-lock.json'),
    JSON.stringify({ version: '0.2.0', packages: { '': { version: '0.2.0' } } }),
  );
  await writeFile(path.join(project, 'compose.yaml'), 'services: {}\n');
  await writeFile(path.join(project, 'server.ts'), 'export {};\n');
  const commands = [];
  let status = ' M server.ts\0?? src/new.ts\0';
  const execute = async (command, args) => {
    commands.push({ command, args });
    if (command === 'gh' && args[0] === 'release' && args[1] === 'view')
      return { code: 1, output: '' };
    if (command === 'git' && args[0] === 'rev-parse') {
      if (args.includes('--is-inside-work-tree'))
        return { code: 0, output: 'true' };
      if (args.includes('--abbrev-ref')) return { code: 0, output: 'main' };
      return { code: 0, output: 'abc123' };
    }
    if (command === 'git' && args[0] === 'remote')
      return {
        code: 0,
        output: 'https://github.com/JaidenW/LLDAP-Subscribe.git',
      };
    if (command === 'git' && args[0] === 'status')
      return { code: 0, output: status };
    if (command === 'git' && args[0] === 'diff' && args.includes('--name-only'))
      return { code: 0, output: 'server.ts\0' };
    if (command === 'git' && args[0] === 'diff') return { code: 1, output: '' };
    return { code: 0, output: '' };
  };
  await publishFixture(t, execute, { project });
  const addIndex = commands.findIndex(
    (c) => c.command === 'git' && c.args[0] === 'add' && c.args.includes('-A'),
  );
  const pushIndex = commands.findIndex(
    (c) => c.command === 'git' && c.args[0] === 'push' && c.args.includes('main'),
  );
  const dockerIndex = commands.findIndex(
    (c) => c.command === 'docker' && c.args.includes('--push'),
  );
  assert.ok(addIndex >= 0 && addIndex < pushIndex && pushIndex < dockerIndex);
  assert.ok(
    commands.some((c) => c.command === 'git' && c.args.includes('commit')),
  );
  status = '?? stray-local-file.txt\0';
  await assert.rejects(
    publishFixture(t, execute, { project }),
    /outside the release allowlist: stray-local-file\.txt/,
  );
});

test('publisher reuses the saved docker login instead of a token prompt', async (t) => {
  const commands = [], requests = [];
  await publishFixture(
    t,
    async (command, args, options = {}) => {
      commands.push({ command, args, options });
      if (command === 'docker-credential-desktop') {
        assert.deepEqual(args, ['get']);
        assert.equal(options.input, 'https://index.docker.io/v1/');
        return {
          code: 0,
          output: JSON.stringify({
            Username: 'watlingj',
            Secret: 'saved-login-fixture',
          }),
        };
      }
      if (command === 'gh' && args[0] === 'release' && args[1] === 'view')
        return { code: 1, output: '' };
      if (command === 'gh' && args[0] === 'repo' && args[1] === 'clone')
        await mkdir(args[3]);
      if (command === 'git' && args[0] === 'diff')
        return { code: 1, output: '' };
      return { code: 0, output: '' };
    },
    { envToken: false, dockerConfig: { credsStore: 'desktop' }, requests },
  );
  const auth = requests.find((r) => r.url.endsWith('/auth/token'));
  assert.equal(JSON.parse(auth.options.body).secret, 'saved-login-fixture');
  // Already logged in: no docker login, and the secret is in no argument.
  assert.ok(
    !commands.some((c) => c.command === 'docker' && c.args[0] === 'login'),
  );
  assert.ok(
    commands.every((c) => !c.args.includes('saved-login-fixture')),
  );
  assert.ok(
    commands.some((c) => c.command === 'docker' && c.args.includes('--push')),
  );
});

test('publisher without a saved login or token explains one-time setup', async (t) => {
  await assert.rejects(
    publishFixture(
      t,
      async (command, args) => {
        if (command === 'gh' && args[0] === 'release' && args[1] === 'view')
          return { code: 1, output: '' };
        if (command === 'gh' && args[0] === 'repo' && args[1] === 'clone')
          await mkdir(args[3]);
        return { code: 0, output: '' };
      },
      { envToken: false, dockerConfig: {} },
    ),
    /docker login -u watlingj/,
  );
});

test('already-published version needs no Docker Hub token at all', async (t) => {
  const commands = [];
  const result = await publishFixture(
    t,
    async (command, args) => {
      commands.push({ command, args });
      if (command === 'git' && args[0] === 'ls-remote')
        return { code: 0, output: 'abc123\trefs/tags/v0.2.0' };
      return { code: 0, output: '' };
    },
    { envToken: false, dockerConfig: {} },
  );
  assert.equal(result.alreadyPublished, true);
  assert.ok(!commands.some((c) => c.command === 'docker'));
});
