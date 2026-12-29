// Runs the tests of the phone's core on a computer: `pnpm test`. The native parts of the
// phone are replaced by the stand-ins in shims/.
//
//   node test/run.mjs [part of a name]

import {spawnSync} from 'node:child_process';
import {globSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const here = fileURLToPath(new URL('.', import.meta.url));
const shim = name => join(here, 'shims', `${name}.ts`);

export const buildForNode = options =>
  build({
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outExtension: {'.js': '.mjs'},
    sourcemap: 'inline',
    logLevel: 'warning',
    alias: {
      '@shared': join(here, '../../shared'),
      '@op-engineering/op-sqlite': shim('op-sqlite'),
      '@react-native-async-storage/async-storage': shim('async-storage'),
      'expo-file-system': shim('file-system'),
      'expo-secure-store': shim('secure-store'),
      'react-native-quick-base64': shim('quick-base64'),
      'react-native-quick-crypto': shim('quick-crypto'),
      ...Object.fromEntries(
        ['expo', 'react-native', 'expo-notifications', 'expo-intent-launcher', 'expo-screen-capture'].map(name => [name, shim('native')]),
      ),
    },
    // Accounts are put into the app when it is built, and tests bring their own.
    external: ['../config/*'],
    ...options,
  });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = process.argv[2] ?? '';
  const outdir = mkdtempSync(join(tmpdir(), 'terminalchat-test-'));
  try {
    await buildForNode({entryPoints: globSync(join(here, `*${only}*.test.ts`)), outdir});
    const files = globSync(join(outdir, '*.mjs'));
    // Without --test-force-exit the phone would try to connect forever.
    const options = ['--no-warnings', '--test', '--test-force-exit'];
    const {status} = spawnSync(process.execPath, [...options, ...files], {
      stdio: 'inherit',
      env: {...process.env, PHONE_DIR: join(outdir, 'phone')},
    });
    process.exitCode = status ?? 1;
  } finally {
    rmSync(outdir, {recursive: true, force: true});
  }
}
