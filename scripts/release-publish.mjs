import { readFile, writeFile, mkdir, copyFile, lstat } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { filesIn } from './release-files.mjs';
import { run } from './release.mjs';

export async function publishRelease(
  { github, docker, version, platforms, work, source, archive, scan },
  dependencies = {},
) {
  const execute = dependencies.run || run;
  const request = dependencies.fetch || fetch;
  const log = dependencies.log || console.log;
  // Complete local preflight before creating either public repository.
  await execute('gh', ['auth', 'status'], { capture: true });
  await execute('git', ['--version'], { capture: true });
  await execute('docker', ['info'], { capture: true });
  await execute('docker', ['buildx', 'version'], { capture: true });
  const username = process.env.DOCKERHUB_USERNAME || docker.split('/')[0];
  const password = process.env.DOCKERHUB_TOKEN;
  if (!password)
    throw Error(
      'Set DOCKERHUB_TOKEN in this terminal. It is passed through docker login --password-stdin.',
    );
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
  const repository = path.join(work, 'repository');
  await execute('gh', ['repo', 'clone', github, repository], { capture: true });
  const tag = 'v' + version;
  const tags = await execute(
    'git',
    ['ls-remote', '--tags', 'origin', 'refs/tags/' + tag],
    { cwd: repository, capture: true },
  );
  if (tags.output)
    throw Error('Version ' + tag + ' already exists. Choose a new version.');
  const tracked = (
    await execute('git', ['ls-files', '-z'], { cwd: repository, capture: true })
  ).output
    .split('\0')
    .filter(Boolean);
  for (const name of tracked) {
    if (
      name.startsWith('data/') ||
      (name.startsWith('.env') && name !== '.env.example')
    )
      throw Error('Private path in existing GitHub checkout: ' + name);
    const file = path.join(repository, name);
    if (!(await lstat(file)).isFile())
      throw Error('Symbolic link in existing GitHub checkout.');
    scan(await readFile(file), name);
  }
  const selected = [];
  for (const from of await filesIn(source)) {
    const name = path.relative(source, from),
      to = path.join(repository, name);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
    selected.push(name);
  }
  await execute('git', ['checkout', '-B', 'main'], {
    cwd: repository,
    capture: true,
  });
  await execute('git', ['add', '--', ...selected], {
    cwd: repository,
    capture: true,
  });
  const diff = await execute('git', ['diff', '--cached', '--quiet'], {
    cwd: repository,
    capture: true,
    allowFailure: true,
  });
  if (diff.code === 1)
    await execute(
      'git',
      [
        '-c',
        'user.name=JaidenW',
        '-c',
        'user.email=JaidenW@users.noreply.github.com',
        'commit',
        '-m',
        'Release ' + tag,
      ],
      { cwd: repository, capture: true },
    );
  else if (diff.code !== 0) throw Error('Could not check release changes.');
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
  await execute('git', ['push', '-u', 'origin', 'main'], { cwd: repository });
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
  await execute('git', ['tag', tag], { cwd: repository });
  await execute('git', ['push', 'origin', tag], { cwd: repository });
  const notes = path.join(work, 'release-notes.md');
  await writeFile(
    notes,
    'LLDAP-Subscribe ' +
      tag +
      '\n\nWeb image: `' +
      docker +
      ':' +
      version +
      '`\n\nOptional bot: `' +
      docker +
      '-bot:' +
      version +
      '`\n\nDownload compose.release.yaml and .env.example. Copy .env.example to .env, configure APP_URL, and run `docker compose -f compose.release.yaml up -d`. See README for setup.\n',
  );
  await execute('gh', [
    'release',
    'create',
    tag,
    archive,
    path.join(work, 'SHA256SUMS'),
    path.join(source, 'compose.release.yaml'),
    path.join(source, '.env.example'),
    '--repo',
    github,
    '--verify-tag',
    '--title',
    'LLDAP-Subscribe ' + tag,
    '--notes-file',
    notes,
  ]);
  log('Published https://github.com/' + github + '/releases/tag/' + tag);
  log('Pull with docker pull ' + docker + ':' + version);
}
