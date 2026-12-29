// Build the Android app: make the project in android/, then run Gradle in it.
//
//   node scripts/gradlew.mjs assembleRelease
//
// android/ is not in the repository. Expo makes it from app.json, plugins/ and modules/, and
// it is made again before every build because it depends on the account that is built in.
// Gradle is started through its wrapper: gradlew.bat on Windows, gradlew elsewhere.

import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const isWindows = process.platform === 'win32';
const mobileDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = join(mobileDir, 'android');
const tasks = process.argv.slice(2);

function run(command, args, cwd) {
  // On Windows both commands are .bat or .cmd files, which only a shell can start.
  const {error, status} = spawnSync(command, args, {cwd, stdio: 'inherit', shell: isWindows});
  if (error) console.error(`failed to start ${command}: ${error.message}`);
  if (error || status !== 0) process.exit(status || 1);
}

if (tasks.includes('clean')) {
  if (!existsSync(androidDir)) process.exit(0);
} else {
  run('pnpm', ['run', 'prebuild'], mobileDir);
}
// The leading .\ or ./ is needed: many systems do not look for programs in the current folder.
run(isWindows ? '.\\gradlew.bat' : './gradlew', tasks, androidDir);
