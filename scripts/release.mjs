import {
  readFile,
  writeFile,
  mkdir,
  mkdtemp,
  lstat,
  copyFile,
  rm,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  rootFiles,
  trees,
  assets,
  filesIn,
  secretScanner,
  releaseCompose,
} from './release-files.mjs';

export async function run(
  command,
  args,
  { cwd, capture = false, input, allowFailure = false } = {},
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: [
        input === undefined ? 'ignore' : 'pipe',
        capture ? 'pipe' : 'inherit',
        capture ? 'pipe' : 'inherit',
      ],
    });
    let output = '';
    if (capture) {
      child.stdout.on('data', (data) => (output += data));
      child.stderr.on('data', () => {});
    }
    child.on('error', (error) =>
      reject(Error('Cannot start ' + command + ': ' + error.code)),
    );
    if (input !== undefined) child.stdin.end(input);
    child.on('close', (code) =>
      code === 0 || allowFailure
        ? resolve({ code, output: output.trim() })
        : reject(Error(command + ' failed (' + code + ').')),
    );
  });
}

async function main() {
  const project = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
  const flags = process.argv.slice(2);
  const options = {
    github: 'JaidenW/LLDAP-Subscribe',
    docker: 'watlingj/lldap-subscribe',
    version: JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8')).version,
    platforms: 'linux/amd64,linux/arm64',
  };
  let publish = false;
  for (let i = 0; i < flags.length; i++) {
    const key = flags[i].replace(/^--/, '');
    if (key === 'help') {
      console.log(
        'node scripts/release.mjs [--version ' + options.version + '] [--github JaidenW/LLDAP-Subscribe] [--docker watlingj/lldap-subscribe] [--platforms linux/amd64,linux/arm64] [--publish]',
      );
      console.log(
        'Without --publish, prepares and checks a local release. --publish commits and pushes GitHub main, publishes Docker images, then tags and creates the GitHub release. Rerunning the same version resumes any unfinished stage.',
      );
      return;
    }
    if (key === 'publish') {
      publish = true;
      continue;
    }
    if (
      !Object.hasOwn(options, key) ||
      !flags[i + 1] ||
      flags[i + 1].startsWith('--')
    )
      throw Error('Invalid option ' + flags[i]);
    options[key] = flags[++i];
  }
  const { github, docker, version, platforms } = options;
  if (
    !/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(github) ||
    !/^[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_.-]*$/.test(docker) ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    !platforms
      .split(',')
      .every((p) => ['linux/amd64', 'linux/arm64'].includes(p))
  )
    throw Error('Check the repository, image, version and platforms.');
  const scan = await secretScanner(project);
  await mkdir(path.join(project, '.release'), { recursive: true });
  const work = await mkdtemp(
    path.join(project, '.release', 'lldap-subscribe-' + version + '-'),
  );
  const source = path.join(work, 'source');
  await mkdir(source);
  const selected = [...rootFiles, ...assets];
  for (const [tree, extensions] of Object.entries(trees))
    for (const file of await filesIn(path.join(project, tree)))
      if (extensions.includes(path.extname(file)))
        selected.push(path.relative(project, file).replaceAll(path.sep, '/'));
  for (const name of selected) {
    const from = path.join(project, name),
      to = path.join(source, name);
    if (!(await lstat(from)).isFile())
      throw Error('Release input must be a regular file: ' + name);
    scan(await readFile(from), name);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  for (const name of ['package.json', 'package-lock.json']) {
    const target = path.join(source, name),
      pkg = JSON.parse(await readFile(target, 'utf8'));
    pkg.version = version;
    if (pkg.packages?.['']) pkg.packages[''].version = version;
    await writeFile(target, JSON.stringify(pkg, null, 2) + '\n');
  }
  const compose = await readFile(path.join(source, 'compose.yaml'), 'utf8');
  await writeFile(
    path.join(source, 'compose.release.yaml'),
    releaseCompose(compose, docker, version),
  );
  console.log('Checking TypeScript, integration tests and production build.');
  const npmCli =
    process.env.npm_execpath ||
    path.join(
      path.dirname(process.execPath),
      'node_modules/npm/bin/npm-cli.js',
    );
  for (const args of [['run', 'lint'], ['test'], ['run', 'build']])
    await run(process.execPath, [npmCli, ...args], { cwd: source });
  const buildDirectory = path.resolve(source, 'dist');
  for (const file of await filesIn(buildDirectory))
    scan(await readFile(file), 'dist/' + path.basename(file));
  if (path.dirname(buildDirectory) !== source)
    throw Error('Unexpected build directory.');
  await rm(buildDirectory, { recursive: true });
  const manifest = [];
  for (const file of await filesIn(source)) {
    const bytes = await readFile(file),
      name = path.relative(source, file).replaceAll(path.sep, '/');
    scan(bytes, name);
    manifest.push(
      createHash('sha256').update(bytes).digest('hex') + '  ' + name,
    );
  }
  await writeFile(
    path.join(source, 'SHA256SUMS'),
    manifest.sort().join('\n') + '\n',
  );
  const archive = path.join(work, 'lldap-subscribe-' + version + '.tar.gz');
  await run('tar', ['-czf', archive, '-C', source, '.']);
  const checksum = createHash('sha256')
    .update(await readFile(archive))
    .digest('hex');
  await writeFile(
    path.join(work, 'SHA256SUMS'),
    checksum + '  ' + path.basename(archive) + '\n',
  );
  console.log(
    'Prepared ' +
      source +
      '\nArchive ' +
      archive +
      '\nChecked ' +
      manifest.length +
      ' files.',
  );
  if (publish) {
    const { publishRelease } = await import('./release-publish.mjs');
    await publishRelease({ ...options, work, source, archive, scan, project });
  } else
    console.log(
      'Local preparation complete. Use --publish to commit and push GitHub, publish images, and create the release.',
    );
}

// This guard also lets the publishing module reuse the command runner.
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
