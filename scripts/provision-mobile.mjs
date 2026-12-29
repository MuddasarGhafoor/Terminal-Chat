// Provision the mobile client for ONE of the two predefined users.
//
// The mobile app bundles its identity at build time by importing
// mobile/src/config/{app.config.json,identity.json}. The desktop instead
// selects a user at runtime via TERMINALCHAT_CONFIG_DIR=config/<user>. This
// script is the mobile analog of that choice: it copies a user's
// keytool-generated config (config/<user>/*) into mobile/src/config/, so the
// keytool output stays the single source of truth and no secrets are
// hand-duplicated.
//
// Usage:
//   node scripts/provision-mobile.mjs <username> [--relay-url ws://host:port]
//
// Examples:
//   node scripts/provision-mobile.mjs alpha
//   node scripts/provision-mobile.mjs beta --relay-url ws://10.0.2.2:9443
//
// Run `pnpm setup:demo` first to generate config/ if it does not exist.

import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function fail(msg) {
  console.error(`provision-mobile: ${msg}`);
  process.exit(1);
}

const args = process.argv.slice(2);
let username = null;
let relayUrl = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--relay-url') {
    relayUrl = args[++i];
  } else if (!a.startsWith('-') && username === null) {
    username = a;
  } else {
    fail(`unexpected argument: ${a}`);
  }
}

if (!username) {
  fail('missing <username>. Usage: node scripts/provision-mobile.mjs <username> [--relay-url ws://host:port]');
}

const srcDir = join(repoRoot, 'config', username);
const appSrc = join(srcDir, 'app.config.json');
const idSrc = join(srcDir, 'identity.json');
if (!existsSync(appSrc) || !existsSync(idSrc)) {
  fail(
    `no provisioned config for ${JSON.stringify(username)} at config/${username}/.\n` +
      `Run "pnpm setup:demo" to generate config/, then pass a real username ` +
      `(the keytool defaults are "alpha" and "beta").`,
  );
}

const appConfig = JSON.parse(readFileSync(appSrc, 'utf8'));
const identity = JSON.parse(readFileSync(idSrc, 'utf8'));

// Sanity: the config must be for this user and structurally complete.
if (appConfig.localUsername !== username) {
  fail(`config/${username}/app.config.json localUsername is ${JSON.stringify(appConfig.localUsername)}, expected ${JSON.stringify(username)}`);
}
if (identity.username !== username) {
  fail(`config/${username}/identity.json username is ${JSON.stringify(identity.username)}, expected ${JSON.stringify(username)}`);
}

if (relayUrl) {
  if (!/^wss?:\/\//i.test(relayUrl)) {
    fail(`--relay-url must start with ws:// or wss:// (got ${JSON.stringify(relayUrl)})`);
  }
  appConfig.relayUrl = relayUrl;
}

const destDir = join(repoRoot, 'mobile', 'src', 'config');
const appDest = join(destDir, 'app.config.json');
const idDest = join(destDir, 'identity.json');
writeFileSync(appDest, JSON.stringify(appConfig, null, 2) + '\n');
writeFileSync(idDest, JSON.stringify(identity, null, 2) + '\n');

const peer = appConfig.users.find(u => u.username !== username);
console.log(`Provisioned mobile as ${username}`);
console.log(`  relayUrl:   ${appConfig.relayUrl}`);
console.log(`  peer:       ${peer ? peer.username : '(none)'}`);
console.log(`  written:    mobile/src/config/app.config.json, identity.json`);
console.log('');
console.log('These files now contain this user\'s secrets (relay token + password-');
console.log('encrypted private key). Treat them like config/ - do not commit to a');
console.log('non-private repo. Build the app again (pnpm -C mobile build:android) to apply.');
