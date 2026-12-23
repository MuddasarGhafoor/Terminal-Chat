// Cross-platform Gradle wrapper runner.
//
// `./gradlew` works on POSIX but breaks on Windows: pnpm runs npm scripts via
// cmd.exe, which rejects the `./` prefix ("'.' is not recognized...") and needs
// the `gradlew.bat` wrapper rather than the Unix `gradlew` shell script. Pick
// the right wrapper for the platform and run it from android/ with whatever
// Gradle tasks were passed on the command line.
//
//   node scripts/gradlew.mjs assembleRelease
import {spawnSync} from 'node:child_process';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const isWindows = process.platform === 'win32';
const androidDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'android');
// The `.\` / `./` prefix is required: cmd.exe rejects the Unix `./`, and many
// Windows setups exclude the current directory from the exe search path, so a
// bare `gradlew.bat` is "not recognized" unless explicitly prefixed.
const wrapper = isWindows ? '.\\gradlew.bat' : './gradlew';

const res = spawnSync(wrapper, process.argv.slice(2), {
  cwd: androidDir,
  stdio: 'inherit',
  // On Windows the .bat wrapper resolves through the shell (PATHEXT).
  shell: isWindows,
});
if (res.error) {
  console.error(`failed to start ${wrapper}: ${res.error.message}`);
  process.exit(1);
}
process.exit(res.status ?? 1);
