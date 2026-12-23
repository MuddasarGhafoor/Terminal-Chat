// Build all FOUR installable apps with a single command:
//
//   alpha-desktop (Windows/macOS/Linux installer for alpha)
//   alpha-mobile  (Android APK for alpha)
//   beta-desktop  (installer for beta)
//   beta-mobile   (Android APK for beta)
//
// Each artifact has that user's credentials + relay URL baked in, so it is
// install-and-run: no config copying, no environment variables, no per-machine
// setup. The single source of truth is the `config/<user>/` folders produced by
// `pnpm setup:demo`.
//
//   Desktop: the user's config/<user>/{app.config.json,identity.json} is staged
//            into desktop/src-tauri/bundled-config/ and bundled as a Tauri
//            resource. At runtime config.rs reads it from resource_dir(). Each
//            build also gets a distinct productName + identifier so alpha's and
//            beta's apps can even coexist on one machine.
//   Mobile:  scripts/provision-mobile.mjs copies the same config into
//            mobile/src/config/ (bundled by Metro at build time), then Gradle
//            assembles a release APK.
//
// Usage:
//   node scripts/build-all.mjs                 # all 4
//   node scripts/build-all.mjs --desktop-only  # just the 2 desktop installers
//   node scripts/build-all.mjs --mobile-only   # just the 2 APKs
//   node scripts/build-all.mjs --user alpha    # just alpha's desktop + mobile
//
// Collected output: dist-apps/<key>-desktop/ and dist-apps/<key>-mobile/.

import {spawnSync} from 'node:child_process';
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  existsSync,
  copyFileSync,
  readdirSync,
  statSync,
} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join, extname, basename} from 'node:path';
import {tmpdir} from 'node:os';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';

const USERS = [
  {
    key: 'alpha',
    username: 'alpha',
    productName: 'Terminal Console (Alpha)',
    identifier: 'com.terminalchat.desktop.alpha',
  },
  {
    key: 'beta',
    username: 'beta',
    productName: 'Terminal Console (Beta)',
    identifier: 'com.terminalchat.desktop.beta',
  },
];

// ----- tiny helpers ---------------------------------------------------------

function log(msg) {
  console.log(`\n\x1b[36m▶ ${msg}\x1b[0m`);
}
function fail(msg) {
  console.error(`\n\x1b[31m✖ build-all: ${msg}\x1b[0m`);
  process.exit(1);
}

// Run a command, inheriting stdio, aborting the whole build on failure.
function run(cmd, args, opts = {}) {
  const printable = [cmd, ...args].join(' ');
  console.log(`  $ ${printable}`);
  const res = spawnSync(cmd, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    // pnpm/gradlew resolve via a shim on Windows; a shell handles that + PATH.
    shell: isWindows,
    ...opts,
  });
  if (res.error) fail(`failed to start "${printable}": ${res.error.message}`);
  if (res.status !== 0) fail(`"${printable}" exited with code ${res.status}`);
}

// Every file under a directory tree, or none if it does not exist.
function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...walkFiles(p));
    else out.push({path: p, mtimeMs: s.mtimeMs, size: s.size});
  }
  return out;
}

function cleanDir(dir) {
  rmSync(dir, {recursive: true, force: true});
  mkdirSync(dir, {recursive: true});
}

// ----- config ---------------------------------------------------------------

function requireConfig(username) {
  const dir = join(repoRoot, 'config', username);
  const app = join(dir, 'app.config.json');
  const id = join(dir, 'identity.json');
  if (!existsSync(app) || !existsSync(id)) {
    fail(
      `no config for "${username}" at config/${username}/.\n` +
        `  Run "pnpm setup:demo" first (optionally with --relay-url wss://... to\n` +
        `  bake your cloud relay in). See docs/setup.md.`,
    );
  }
  return {dir, appConfig: JSON.parse(readFileSync(app, 'utf8'))};
}

// ----- desktop ---------------------------------------------------------------

const BUNDLED = join(repoRoot, 'desktop', 'src-tauri', 'bundled-config');
// Tauri writes installers under the Cargo target dir. In this workspace that is
// the repo-root target/, but tolerate a per-crate target/ too.
const BUNDLE_OUT_CANDIDATES = [
  join(repoRoot, 'target', 'release', 'bundle'),
  join(repoRoot, 'desktop', 'src-tauri', 'target', 'release', 'bundle'),
];

function stageDesktopConfig(username) {
  cleanDir(BUNDLED);
  for (const f of ['app.config.json', 'identity.json']) {
    copyFileSync(join(repoRoot, 'config', username, f), join(BUNDLED, f));
  }
}

function clearStagedConfig() {
  for (const f of ['app.config.json', 'identity.json']) {
    rmSync(join(BUNDLED, f), {force: true});
  }
}

function buildDesktop(user) {
  log(`Desktop installer for ${user.username} (${user.productName})`);
  requireConfig(user.username);
  stageDesktopConfig(user.username);

  // Merge overrides onto tauri.conf.json without mutating the tracked file.
  // A temp file avoids cross-platform shell-quoting of inline JSON.
  const override = {
    productName: user.productName,
    identifier: user.identifier,
    bundle: {resources: ['bundled-config/*']},
  };
  const overridePath = join(tmpdir(), `tauri.${user.key}.conf.json`);
  writeFileSync(overridePath, JSON.stringify(override, null, 2));

  const startedAt = Date.now();
  try {
    run('pnpm', ['-C', 'desktop', 'tauri', 'build', '--config', overridePath]);
  } finally {
    clearStagedConfig();
    rmSync(overridePath, {force: true});
  }

  // Collect every installer this build just produced (newer than startedAt).
  const dest = join(repoRoot, 'dist-apps', `${user.key}-desktop`);
  cleanDir(dest);
  const installerExts = new Set([
    '.exe',
    '.msi',
    '.dmg',
    '.deb',
    '.rpm',
    '.appimage',
  ]);
  const fresh = BUNDLE_OUT_CANDIDATES.flatMap(walkFiles)
    .filter(f => f.mtimeMs >= startedAt - 1000)
    .filter(f => installerExts.has(extname(f.path).toLowerCase()));
  if (fresh.length === 0) {
    fail(
      `no installer found under ${BUNDLE_OUT_CANDIDATES.join(' or ')} after ` +
        `building ${user.username}.\n  Check the Tauri build output above.`,
    );
  }
  for (const f of fresh) {
    const ext = extname(f.path);
    // e.g. alpha-desktop-setup.exe / alpha-desktop.msi
    const suffix = ext.toLowerCase() === '.exe' ? '-setup' : '';
    const out = join(dest, `${user.key}-desktop${suffix}${ext}`);
    copyFileSync(f.path, out);
    console.log(`  → ${out}`);
  }
}

// ----- mobile ----------------------------------------------------------------

function buildMobile(user) {
  log(`Mobile APK for ${user.username}`);
  const {appConfig} = requireConfig(user.username);
  const relayUrl = appConfig.relayUrl;

  // Provision bundles this user's config (with its relay URL) into the app.
  run('node', [
    'scripts/provision-mobile.mjs',
    user.username,
    '--relay-url',
    relayUrl,
  ]);
  run('pnpm', ['-C', 'mobile', 'build:android']);

  const apkDir = join(
    repoRoot,
    'mobile',
    'android',
    'app',
    'build',
    'outputs',
    'apk',
    'release',
  );
  const apks = walkFiles(apkDir).filter(
    f => extname(f.path).toLowerCase() === '.apk',
  );
  if (apks.length === 0) {
    fail(`no APK found under ${apkDir} after building ${user.username}.`);
  }
  const dest = join(repoRoot, 'dist-apps', `${user.key}-mobile`);
  cleanDir(dest);
  // Prefer the universal/release APK; copy them all, named by user.
  for (const f of apks) {
    const out = join(dest, `${user.key}-mobile-${basename(f.path)}`);
    copyFileSync(f.path, out);
    console.log(`  → ${out}`);
  }
}

// ----- main ------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {desktop: true, mobile: true, users: USERS};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--desktop-only') opts.mobile = false;
    else if (a === '--mobile-only') opts.desktop = false;
    else if (a === '--user') {
      const key = argv[++i];
      const u = USERS.find(x => x.key === key || x.username === key);
      if (!u) fail(`unknown --user "${key}" (use "alpha" or "beta")`);
      opts.users = [u];
    } else fail(`unexpected argument: ${a}`);
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  log('TerminalChat - building installable apps');
  console.log(
    `  users:   ${opts.users.map(u => u.username).join(', ')}\n` +
      `  targets: ${[opts.desktop && 'desktop', opts.mobile && 'mobile']
        .filter(Boolean)
        .join(' + ')}`,
  );

  for (const user of opts.users) {
    if (opts.desktop) buildDesktop(user);
    if (opts.mobile) buildMobile(user);
  }

  log('Done. Collected artifacts:');
  const distApps = join(repoRoot, 'dist-apps');
  for (const f of walkFiles(distApps)) {
    console.log(`  ${f.path.replace(repoRoot + (isWindows ? '\\' : '/'), '')}` +
      `  (${(f.size / 1024 / 1024).toFixed(1)} MB)`);
  }
  console.log(
    '\nInstall each file on its owner\'s device. They connect to the relay in\n' +
      'their baked config and start talking - no further setup.',
  );
}

main();
