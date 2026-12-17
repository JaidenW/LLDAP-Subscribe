import {
  readFile,
  writeFile,
  mkdir,
  copyFile,
  lstat,
  rm,
} from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import {
  filesIn,
  rootFiles,
  trees,
  assets,
  releaseCompose,
} from './release-files.mjs';
import { run } from './release.mjs';

// Publishing order is deliberate and resumable:
//   1. Commit the working tree and push GitHub main.
//   2. Publish the Docker images.
//   3. Tag the release commit and push the tag.
//   4. Create (or update) the GitHub release.
// A failure at any stage can be retried with the same command and version:
// an existing tag + release short-circuits, an existing tag without a
// release resumes at the image stage, and image pushes simply overwrite
// the same version tag. GitHub therefore never lags Docker Hub again.

// One-time setup: `docker login -u <user>` with a no-expiry Docker Hub
// personal access token stores it in the OS credential store (Docker
// Desktop on Windows). Read it back through the configured credential
// helper so publishing never prompts again. The secret stays in memory:
// it is never logged, written to disk, or put in the environment.
const DOCKER_HUB_REGISTRY = 'https://index.docker.io/v1/';
export async function storedDockerHubCredential(execute, username, configPath) {
  const file =
    configPath ||
    path.join(process.env.DOCKER_CONFIG || path.join(homedir(), '.docker'), 'config.json');
  let config;
  try {
    config = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
  const helpers = config.credHelpers || {};
  const helper =
    helpers[DOCKER_HUB_REGISTRY] ||
    helpers['index.docker.io/v1'] ||
    helpers['registry-1.docker.io'] ||
    config.credsStore;
  if (helper && /^[a-zA-Z0-9._-]+$/.test(helper)) {
    const result = await execute('docker-credential-' + helper, ['get'], {
      input: DOCKER_HUB_REGISTRY,
      capture: true,
      allowFailure: true,
    });
    if (result.code === 0) {
      try {
        const credential = JSON.parse(result.output);
        if (credential.Username === username && credential.Secret)
          return credential.Secret;
      } catch {}
    }
    return null;
  }
  // No credential helper: Docker may have stored a base64 auth entry.
  const auth = (config.auths || {})[DOCKER_HUB_REGISTRY]?.auth;
  if (auth) {
    const decoded = Buffer.from(auth, 'base64').toString('utf8');
    const split = decoded.indexOf(':');
    if (split > 0 && decoded.slice(0, split) === username)
      return decoded.slice(split + 1);
  }
  return null;
}

export async function publishRelease(
  { github, docker, version, platforms, work, source, archive, scan, project },
  dependencies = {},
) {
  const execute = dependencies.run || run;
  const request = dependencies.fetch || fetch;
  const log = dependencies.log || console.log;
  const tag = 'v' + version;
  const git = (args, options = {}) =>
    execute('git', args, { cwd: repository, capture: true, ...options });

  // Complete local preflight before creating either public repository.
  await execute('gh', ['auth', 'status'], { capture: true });
  await execute('git', ['--version'], { capture: true });

  const existing = await execute(
    'gh',
    ['api', 'repos/' + github, '--include'],
    { capture: true, allowFailure: true },
  );
  if (existing.code !== 0) {
    if (!existing.output.includes('404'))
      throw Error('Cannot check GitHub repository. Check gh auth login.');
    await execute('gh', [
      'repo',
      'create',
      github,
      '--public',
      '--description',
      'Self-hosted LLDAP membership and subscription management',
    ]);
  }

  // Commit from the real working tree when it is a checkout of the target
  // repository, so the local clone and GitHub stay in step. Otherwise fall
  // back to committing the checked snapshot into a fresh clone.
  let repository = null;
  let local = false;
  if (project) {
    const inside = await execute(
      'git',
      ['rev-parse', '--is-inside-work-tree'],
      { cwd: project, capture: true, allowFailure: true },
    );
    if (inside.code === 0 && inside.output === 'true') {
      const remote = await execute('git', ['remote', 'get-url', 'origin'], {
        cwd: project,
        capture: true,
        allowFailure: true,
      });
      const normalized = remote.output
        .trim()
        .replace(/\.git$/, '')
        .toLowerCase();
      if (
        remote.code === 0 &&
        (normalized.endsWith('github.com/' + github.toLowerCase()) ||
          normalized.endsWith('github.com:' + github.toLowerCase()))
      ) {
        repository = project;
        local = true;
      }
    }
  }
  if (!repository) {
    repository = path.join(work, 'repository');
    await execute('gh', ['repo', 'clone', github, repository], {
      capture: true,
    });
  }

  const remoteTag = (
    await git(['ls-remote', '--tags', 'origin', 'refs/tags/' + tag])
  ).output.trim();
  const releaseView = await execute(
    'gh',
    ['release', 'view', tag, '--repo', github, '--json', 'tagName'],
    { capture: true, allowFailure: true },
  );
  const releaseExists = releaseView.code === 0;
  if (remoteTag && releaseExists) {
    log(
      'Version ' +
        tag +
        ' is already published: https://github.com/' +
        github +
        '/releases/tag/' +
        tag,
    );
    return { alreadyPublished: true };
  }

  await execute('docker', ['info'], { capture: true });
  await execute('docker', ['buildx', 'version'], { capture: true });
  const username = process.env.DOCKERHUB_USERNAME || docker.split('/')[0];
  // DOCKERHUB_TOKEN (CI / one-off override) wins; otherwise reuse the
  // saved `docker login` credential so no token prompt is needed.
  let password = process.env.DOCKERHUB_TOKEN;
  const fromEnvironment = Boolean(password);
  if (!password)
    password = await storedDockerHubCredential(
      execute,
      username,
      dependencies.dockerConfigPath,
    );
  if (!password)
    throw Error(
      'No saved Docker Hub login for ' +
        username +
        '. One-time setup: create a Docker Hub personal access token ' +
        '(Read & Write, no expiration) at hub.docker.com, then run ' +
        '`docker login -u ' +
        username +
        '` once and paste it there. Publishing reuses that saved login ' +
        'afterwards. Or set DOCKERHUB_TOKEN in this terminal.',
    );
  if (!fromEnvironment)
    log('Using saved Docker Hub login for ' + username + ' (no token prompt).');
  async function hub(endpoint, options = {}) {
    return request('https://hub.docker.com/v2/' + endpoint, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
  }
  const login = await hub('auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: username, secret: password }),
  });
  if (!login.ok)
    throw Error(
      'Docker Hub authentication failed (HTTP ' + login.status + ').',
    );
  const auth = await login.json(),
    token = auth.access_token || auth.token;
  if (!token) throw Error('Docker Hub did not return an access token.');
  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json',
  };
  // A saved login is already in the credential store; only an
  // environment token needs an explicit docker login.
  if (fromEnvironment)
    await execute(
      'docker',
      ['login', '--username', username, '--password-stdin'],
      { input: password + '\n', capture: true },
    );
  const smoke = 'lldap-subscribe-smoke-' + randomBytes(6).toString('hex');
  await execute('docker', [
    'buildx',
    'build',
    '--load',
    '--platform',
    process.arch === 'arm64' ? 'linux/arm64' : 'linux/amd64',
    '-t',
    smoke,
    source,
  ]);
  try {
    await execute(
      'docker',
      ['run', '-d', '--name', smoke, '--network', 'none', smoke],
      { capture: true },
    );
    let healthy = false;
    for (let i = 0; i < 20 && !healthy; i++) {
      const check = await execute(
        'docker',
        [
          'exec',
          smoke,
          'node',
          '-e',
          "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))",
        ],
        { capture: true, allowFailure: true },
      );
      healthy = check.code === 0;
      if (!healthy) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (!healthy) throw Error('Container smoke test failed.');
  } finally {
    await execute('docker', ['rm', '-f', '-v', smoke], {
      capture: true,
      allowFailure: true,
    });
  }
  await execute('docker', [
    'buildx',
    'build',
    '--load',
    '-t',
    smoke + '-bot',
    path.join(source, 'bot'),
  ]);

  const inScope = (name) =>
    rootFiles.includes(name) ||
    assets.includes(name) ||
    name === 'compose.release.yaml' ||
    Object.entries(trees).some(
      ([tree, extensions]) =>
        name.startsWith(tree + '/') &&
        extensions.includes(path.posix.extname(name)),
    );
  const privatePath = (name) =>
    name.startsWith('data/') ||
    name === 'publish-docker.local.ps1' ||
    (name.startsWith('.env') && name !== '.env.example');
  async function scanStaged() {
    const staged = (await git(['diff', '--cached', '--name-only', '-z'])).output
      .split('\0')
      .filter(Boolean);
    for (const name of staged) {
      if (privatePath(name))
        throw Error('Private path staged for release commit: ' + name);
      const file = path.join(repository, name);
      try {
        if ((await lstat(file)).isFile()) scan(await readFile(file), name);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
  async function commitIfChanged() {
    const diff = await git(['diff', '--cached', '--quiet'], {
      allowFailure: true,
    });
    if (diff.code === 1) {
      const identity = await git(['config', 'user.email'], {
        allowFailure: true,
      });
      const identityArgs =
        identity.code === 0 && identity.output
          ? []
          : [
              '-c',
              'user.name=JaidenW',
              '-c',
              'user.email=JaidenW@users.noreply.github.com',
            ];
      await git([...identityArgs, 'commit', '-m', 'Release ' + tag]);
      log('Committed Release ' + tag + '.');
    } else if (diff.code !== 0)
      throw Error('Could not check release changes.');
  }

  if (remoteTag) {
    // Resume after the tag was pushed but the release was not created.
    // The tagged commit is the release source; refuse to publish different
    // code under the same version.
    await git(['fetch', 'origin', 'refs/tags/' + tag + ':refs/tags/' + tag], {
      allowFailure: true,
    });
    if (!local) await git(['checkout', tag]);
    const head = (await git(['rev-parse', 'HEAD'])).output;
    const tagged = await git(['rev-parse', tag + '^{commit}'], {
      allowFailure: true,
    });
    if (tagged.code !== 0 || tagged.output !== head)
      throw Error(
        'Version ' +
          tag +
          ' is already tagged at a different commit. Choose a new version.',
      );
    const status = (await git(['status', '--porcelain'])).output;
    if (status)
      throw Error(
        'Working tree has uncommitted changes but ' +
          tag +
          ' is already tagged. Choose a new version for changed code.',
      );
    log('Resuming ' + tag + ': tag exists, GitHub release is missing.');
  } else if (local) {
    const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).output;
    if (branch !== 'main')
      throw Error(
        'Publish from the main branch (currently on ' + branch + ').',
      );
    await git(['fetch', 'origin', 'main'], { allowFailure: true });
    const originMain = await git(['rev-parse', '--verify', 'origin/main'], {
      allowFailure: true,
    });
    if (originMain.code === 0) {
      const ancestor = await git(
        ['merge-base', '--is-ancestor', 'origin/main', 'HEAD'],
        { allowFailure: true },
      );
      if (ancestor.code !== 0)
        throw Error(
          'origin/main has commits that are not in this checkout. Pull or rebase before publishing.',
        );
    }
    const tracked = (await git(['ls-files', '-z'])).output
      .split('\0')
      .filter(Boolean);
    for (const name of tracked)
      if (privatePath(name))
        throw Error('Private path tracked in this checkout: ' + name);
    // git add -A respects .gitignore (.env, data/, .release/, the local
    // publish wrapper), but refuse untracked files outside the release
    // allowlist so stray local files are never committed by accident.
    const entries = (
      await git(['status', '--porcelain=v1', '-z', '--untracked-files=all'])
    ).output.split('\0');
    const stray = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry) continue;
      const name = entry.slice(3);
      if (/[RC]/.test(entry.slice(0, 2))) i++; // rename/copy origin path
      if (entry.startsWith('??') && !inScope(name)) stray.push(name);
    }
    if (stray.length)
      throw Error(
        'Untracked files outside the release allowlist: ' +
          stray.join(', ') +
          '. Add them to scripts/release-files.mjs, .gitignore them, or remove them before publishing.',
      );
    // Keep the working tree version files in step with the snapshot.
    for (const name of ['package.json', 'package-lock.json']) {
      const target = path.join(repository, name),
        pkg = JSON.parse(await readFile(target, 'utf8'));
      if (
        pkg.version !== version ||
        (pkg.packages?.[''] && pkg.packages[''].version !== version)
      ) {
        pkg.version = version;
        if (pkg.packages?.['']) pkg.packages[''].version = version;
        await writeFile(target, JSON.stringify(pkg, null, 2) + '\n');
      }
    }
    const compose = await readFile(
      path.join(repository, 'compose.yaml'),
      'utf8',
    );
    const releaseComposeText = releaseCompose(compose, docker, version);
    const composeTarget = path.join(repository, 'compose.release.yaml');
    const currentCompose = await readFile(composeTarget, 'utf8').catch(
      () => '',
    );
    if (currentCompose !== releaseComposeText)
      await writeFile(composeTarget, releaseComposeText);
    await git(['add', '-A']);
    await scanStaged();
    await commitIfChanged();
    await execute('git', ['push', '-u', 'origin', 'main'], {
      cwd: repository,
    });
    log('Pushed main to https://github.com/' + github + '.');
  } else {
    const tracked = (await git(['ls-files', '-z'])).output
      .split('\0')
      .filter(Boolean);
    for (const name of tracked) {
      if (privatePath(name))
        throw Error('Private path in existing GitHub checkout: ' + name);
      const file = path.join(repository, name);
      if (!(await lstat(file)).isFile())
        throw Error('Symbolic link in existing GitHub checkout.');
      scan(await readFile(file), name);
    }
    await git(['checkout', '-B', 'main']);
    const selected = [];
    for (const from of await filesIn(source)) {
      const name = path.relative(source, from).replaceAll(path.sep, '/');
      // SHA256SUMS is a generated release asset, not source; it is also
      // gitignored, so staging it would fail.
      if (name === 'SHA256SUMS') continue;
      const to = path.join(repository, name);
      await mkdir(path.dirname(to), { recursive: true });
      await copyFile(from, to);
      selected.push(name);
    }
    // Remove tracked release-scope files that no longer exist locally.
    for (const name of tracked)
      if (
        (inScope(name) || name === 'SHA256SUMS') &&
        !selected.includes(name)
      )
        await rm(path.join(repository, name), { force: true });
    await git(['add', '-A']);
    await scanStaged();
    await commitIfChanged();
    await execute('git', ['push', '-u', 'origin', 'main'], {
      cwd: repository,
    });
    log('Pushed main to https://github.com/' + github + '.');
  }

  const [namespace, name] = docker.split('/');
  for (const image of [name, name + '-bot']) {
    const response = await hub(
      'namespaces/' + namespace + '/repositories/' + image,
      { headers },
    );
    if (response.status === 404) {
      const created = await hub('namespaces/' + namespace + '/repositories', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: image,
          namespace,
          registry: 'docker.io',
          is_private: false,
          description: 'LLDAP membership and subscription management',
        }),
      });
      if (!created.ok)
        throw Error(
          'Cannot create Docker Hub repository ' +
            image +
            ' (HTTP ' +
            created.status +
            ').',
        );
    } else if (!response.ok)
      throw Error(
        'Cannot check Docker Hub repository (HTTP ' + response.status + ').',
      );
  }
  for (const [image, context] of [
    [docker, source],
    [docker + '-bot', path.join(source, 'bot')],
  ]) {
    await execute('docker', [
      'buildx',
      'build',
      '--platform',
      platforms,
      '--provenance=mode=min',
      '--sbom=true',
      '--label',
      'org.opencontainers.image.source=https://github.com/' + github,
      '--label',
      'org.opencontainers.image.version=' + version,
      '-t',
      image + ':' + version,
      '-t',
      image + ':latest',
      '--push',
      context,
    ]);
    await execute(
      'docker',
      ['buildx', 'imagetools', 'inspect', image + ':' + version],
      { capture: true },
    );
  }

  if (!remoteTag) {
    await git(['tag', tag], { capture: false });
    const tagPush = await execute('git', ['push', 'origin', tag], {
      cwd: repository,
      capture: true,
      allowFailure: true,
    });
    if (tagPush.code !== 0) {
      const recheck = (
        await git(['ls-remote', '--tags', 'origin', 'refs/tags/' + tag])
      ).output.trim();
      if (!recheck) throw Error('Could not push tag ' + tag + '.');
    }
  }

  const previous = await git(
    ['describe', '--tags', '--abbrev=0', remoteTag ? 'HEAD^' : 'HEAD'],
    { allowFailure: true },
  );
  const range =
    previous.code === 0 && previous.output && previous.output !== tag
      ? previous.output + '..HEAD'
      : 'HEAD';
  const changes = (
    await git(['log', range, '--pretty=format:- %s', '-20'], {
      allowFailure: true,
    })
  ).output
    .split('\n')
    .filter((line) => line && line !== '- Release ' + tag);
  const architectures = platforms
    .split(',')
    .map((p) => p.replace('linux/', '').toUpperCase())
    .join(' and ');
  const notes = path.join(work, 'release-notes.md');
  await writeFile(
    notes,
    'LLDAP-Subscribe ' +
      version +
      '\n\n' +
      (changes.length ? changes.join('\n') + '\n\n' : '') +
      'Both Docker images are available for Linux ' +
      architectures +
      ' as `' +
      version +
      '` and `latest`.\n\n' +
      "Download this release's `compose.release.yaml` into your existing deployment folder, preserving `.env` and your data volume, then run:\n\n" +
      '```sh\ndocker compose -f compose.release.yaml pull\ndocker compose -f compose.release.yaml up -d\n```\n\n' +
      'For a new installation, also download `.env.example`, copy it to `.env`, configure `APP_URL`, and see the README setup guide.\n\n' +
      'Validation: TypeScript, integration tests, production build, credential scans, and container smoke checks passed before publication.\n',
  );
  const releaseAssets = [
    archive,
    path.join(work, 'SHA256SUMS'),
    path.join(source, 'compose.release.yaml'),
    path.join(source, '.env.example'),
  ];
  if (releaseExists) {
    await execute('gh', [
      'release',
      'edit',
      tag,
      '--repo',
      github,
      '--title',
      'LLDAP-Subscribe ' + version,
      '--notes-file',
      notes,
    ]);
    await execute('gh', [
      'release',
      'upload',
      tag,
      ...releaseAssets,
      '--repo',
      github,
      '--clobber',
    ]);
  } else
    await execute('gh', [
      'release',
      'create',
      tag,
      ...releaseAssets,
      '--repo',
      github,
      '--verify-tag',
      '--title',
      'LLDAP-Subscribe ' + version,
      '--notes-file',
      notes,
    ]);
  log('Published https://github.com/' + github + '/releases/tag/' + tag);
  log('Pull with docker pull ' + docker + ':' + version);
}
