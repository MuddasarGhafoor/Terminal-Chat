// The version number stands in several files, and all of them must agree.
//
//   node scripts/version.mjs          show it, and fail if the files do not agree
//   node scripts/version.mjs 1.1.0    set it everywhere

import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const JSON_VERSION = /("version": ")(\d+\.\d+\.\d+)(")/;
const PLACES = [
  ['package.json', JSON_VERSION],
  ['desktop/package.json', JSON_VERSION],
  ['desktop/src-tauri/tauri.conf.json', JSON_VERSION],
  ['mobile/package.json', JSON_VERSION],
  ['mobile/app.json', JSON_VERSION],
  ['Cargo.toml', /(\[workspace\.package\]\s+version = ")(\d+\.\d+\.\d+)(")/],
  ['Cargo.lock', /(name = "terminalchat[\w-]*"\s+version = ")(\d+\.\d+\.\d+)(")/g],
];
/** Android compares this whole number, not the version. */
const ANDROID = ['mobile/app.json', /("versionCode": )(\d+)()/];

const read = file => readFileSync(join(repoRoot, file), 'utf8');
const found = ([file, pattern]) =>
  [...read(file).matchAll(new RegExp(pattern, 'g'))].map(match => match[2]);

function androidNumber(version) {
  const [major, minor, patch] = version.split('.').map(Number);
  return String(major * 10_000 + minor * 100 + patch);
}

function set([file, pattern], value) {
  writeFileSync(join(repoRoot, file), read(file).replace(pattern, (_, before, _old, after) => before + value + after));
}

const wanted = process.argv[2];
if (wanted !== undefined) {
  if (!/^\d+\.\d{1,2}\.\d{1,2}$/.test(wanted)) {
    console.error('Write the version like this: 1.2.0');
    process.exit(1);
  }
  for (const place of PLACES) set(place, wanted);
  set(ANDROID, androidNumber(wanted));
}

const version = found(PLACES[0])[0];
const wrong = PLACES.filter(place => {
  const all = found(place);
  return all.length === 0 || all.some(one => one !== version);
}).map(([file]) => file);
if (found(ANDROID)[0] !== androidNumber(version)) wrong.push(`${ANDROID[0]} (versionCode)`);
if (wrong.length > 0) {
  console.error(`These files do not have version ${version}: ${wrong.join(', ')}`);
  process.exit(1);
}
console.log(version);
