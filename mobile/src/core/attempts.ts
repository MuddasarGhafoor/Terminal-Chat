// Waiting times after wrong passwords, the same as on the desktop
// (desktop/src-tauri/src/attempts.rs): a few mistakes are free, then every
// wrong password means a longer wait, also after restarting the app.

import {loadAttempts, saveAttempts, type Attempts} from './prefs';

/** Wrong passwords in a row that are allowed without a longer wait. */
const FREE = 4;
/** Seconds to wait after each further one; the last value stays. */
const WAITS = [30, 60, 300, 900];
const LONGEST = WAITS[WAITS.length - 1];

let current: Attempts | null = null;

async function attempts(): Promise<Attempts> {
  current ??= await loadAttempts();
  return current;
}

async function save(next: Attempts): Promise<void> {
  current = next;
  await saveAttempts(next);
}

/** Seconds until the next password can be tried. */
export async function secondsToWait(): Promise<number> {
  const {blockedUntil} = await attempts();
  return Math.min(LONGEST, Math.max(0, Math.ceil((blockedUntil - Date.now()) / 1000)));
}

export async function passwordFailed(): Promise<void> {
  const failures = (await attempts()).failures + 1;
  const wait = failures > FREE ? WAITS[Math.min(failures - FREE, WAITS.length) - 1] : 0;
  await save({failures, blockedUntil: wait ? Date.now() + wait * 1000 : 0});
}

export async function passwordSucceeded(): Promise<void> {
  if ((await attempts()).failures > 0) await save({failures: 0, blockedUntil: 0});
}
