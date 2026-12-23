// Prepare (or refresh) the DEVELOPMENT environment with one command.
//
// Use this on a fresh clone, or to get back to a clean, runnable dev state after
// `pnpm build:all` (which reinstalls node_modules, rebuilds the Rust crates,
// regenerates config if missing, and re-provisions the mobile app for LOCAL
// testing). After it finishes you can immediately run the relay and the two
// desktop apps.
//
// Usage:
//   node scripts/dev-setup.mjs                      # deps + native + config + provision
//   node scripts/dev-setup.mjs --clean              # also wipe dist/android/dist-apps first
//   node scripts/dev-setup.mjs --relay-url ws://10.0.2.2:9443
//                                                   # mobile relay for the Android emulator
//
// It does NOT start anything. The final message tells you the run commands.

import {spawnSync} from 'node:child_process';
import {existsSync, rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';

// Emulator reaches the host relay at 10.0.2.2; a physical phone would use the
// PC's LAN IP or your cloud wss:// URL. Override with --relay-url.
const DEFAULT_MOBILE_RELAY = 'ws://10.0.2.2:9443';
const DEV_MOBILE_USER = 'alpha';

function log(msg) {
  console.log(`\n\x1b[36m▶ ${msg}\x1b[0m`);
}
function fail(msg) {
  console.error(`\n\x1b[31m✖ dev-setup: ${msg}\x1b[0m`);
  process.exit(1);
}
function run(cmd, args) {
  console.log(`  $ ${[cmd, ...args].join(' ')}`);
  const res = spawnSync(cmd, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: isWindows,
  });
  if (res.error) fail(`failed to start "${cmd}": ${res.error.message}`);
  if (res.status !== 0) fail(`"${cmd} ${args.join(' ')}" exited with ${res.status}`);
}

const argv = process.argv.slice(2);
let clean = false;
let mobileRelay = DEFAULT_MOBILE_RELAY;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--clean') clean = true;
  else if (argv[i] === '--relay-url') mobileRelay = argv[++i];
  else fail(`unexpected argument: ${argv[i]}`);
}

if (clean) {
  log('Cleaning build artifacts');
  for (const p of [
    'desktop/dist',
    'dist-apps',
    'mobile/android/app/build',
    'desktop/src-tauri/bundled-config/app.config.json',
    'desktop/src-tauri/bundled-config/identity.json',
  ]) {
    const abs = join(repoRoot, p);
    if (existsSync(abs)) {
      rmSync(abs, {recursive: true, force: true});
      console.log(`  removed ${p}`);
    }
  }
}

log('Installing JS dependencies (desktop + mobile)');
run('pnpm', ['-C', 'desktop', 'install']);
run('pnpm', ['-C', 'mobile', 'install']);

log('Building Rust crates (relay + keytool, release)');
run('cargo', ['build', '--release', '-p', 'terminalchat-relay', '-p', 'terminalchat-keytool']);

log('Ensuring config exists');
if (existsSync(join(repoRoot, 'config', 'relay.config.json'))) {
  console.log('  config/ already present — leaving it untouched');
} else {
  console.log('  no config/ — generating demo users (alpha, beta)');
  run('pnpm', ['setup:demo']);
}

log('Building desktop frontend (type-check + dist)');
run('pnpm', ['-C', 'desktop', 'build']);

log(`Provisioning mobile for local dev as ${DEV_MOBILE_USER} (${mobileRelay})`);
run('node', ['scripts/provision-mobile.mjs', DEV_MOBILE_USER, '--relay-url', mobileRelay]);

log('Development environment ready.');
console.log(
  [
    '',
    'Run these in separate terminals from the repo root:',
    '',
    '  1) Relay:            pnpm relay',
    '  2) Desktop as alpha: pnpm dev:user-a',
    '  3) Desktop as beta:  pnpm dev:user-b',
    '',
    'Mobile (emulator running, Metro in one terminal):',
    '  pnpm -C mobile start        # bundler',
    '  pnpm -C mobile android      # build + install the dev app',
    '',
    `Mobile is provisioned as ${DEV_MOBILE_USER} against ${mobileRelay}.`,
    'Re-run with "--relay-url ..." or provision:mobile to point elsewhere.',
  ].join('\n'),
);
