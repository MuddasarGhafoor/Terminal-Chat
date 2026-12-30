// Make the key that the Android app is signed with.
//
//   pnpm -C mobile signing-key
//
// Android installs an update only when it is signed with the same key as the app it replaces.
// The key is made once, and is one file: mobile/signing-key.json. It is never committed. Keep a
// copy in a safe place, because without it nobody can make an update any more.
//
// plugins/android.js uses the file for every build on this computer. GitHub needs its content
// as a secret, see docs/setup.md.

import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'signing-key.json');
const ALIAS = 'terminalchat';
const YEARS = 33;

// Git for Windows brings OpenSSL along, but does not put it in the PATH.
const PROGRAMS = [
  'openssl',
  'C:/Program Files/Git/usr/bin/openssl.exe',
  'C:/Program Files/Git/mingw64/bin/openssl.exe',
];

function stop(message) {
  console.error(message);
  process.exit(1);
}

if (existsSync(FILE)) stop(`There is a key already: ${FILE}\nA new one could not update the apps that are installed.`);
const openssl = PROGRAMS.find(program => spawnSync(program, ['version']).status === 0);
if (!openssl) stop('OpenSSL was not found. It comes with Git: https://git-scm.com');

const password = randomBytes(24).toString('hex');
const folder = mkdtempSync(join(tmpdir(), 'signing-key-'));

function run(...args) {
  const {status, stderr} = spawnSync(openssl, args, {cwd: folder, env: {...process.env, KEY_PASSWORD: password}});
  if (status !== 0) throw new Error(`OpenSSL failed:\n${stderr}`);
}

try {
  writeFileSync(join(folder, 'settings'), '[req]\nprompt = no\ndistinguished_name = name\n[name]\nCN = TerminalChat\n');
  run(
    ...['req', '-x509', '-newkey', 'rsa:4096', '-sha256', '-days', String(YEARS * 365), '-config', 'settings'],
    ...['-keyout', 'key', '-passout', 'env:KEY_PASSWORD', '-out', 'certificate'],
  );
  run(
    ...['pkcs12', '-export', '-name', ALIAS, '-inkey', 'key', '-passin', 'env:KEY_PASSWORD'],
    ...['-in', 'certificate', '-out', 'keystore', '-passout', 'env:KEY_PASSWORD'],
  );
  const keystore = readFileSync(join(folder, 'keystore')).toString('base64');
  writeFileSync(FILE, `${JSON.stringify({alias: ALIAS, password, keystore})}\n`, {flag: 'wx', mode: 0o600});
} catch (error) {
  stop(error.message);
} finally {
  rmSync(folder, {recursive: true, force: true});
}

console.log(`The key is in ${FILE}

1. Copy this file to a safe place. Never put it in the repository or in a chat.
2. For the builds on GitHub, save its whole content as the secret ANDROID_SIGNING_KEY:
   Settings > Secrets and variables > Actions > New repository secret`);
