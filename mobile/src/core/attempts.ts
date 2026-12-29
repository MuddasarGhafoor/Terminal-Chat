// Waiting times after wrong passwords, the same as on the desktop
// (desktop/src-tauri/src/attempts.rs): a few mistakes are free, then every
// wrong password means a longer wait, also after restarting the app. A few wrong PINs
// mean that the password is needed.

import {loadAttempts, saveAttempts, type Attempts} from './prefs';

/** Wrong passwords in a row that are allowed without a longer wait. */
const FREE = 4;
/** Seconds to wait after each further one; the last value stays. */
const WAITS = [30, 60, 300, 900];
const LONGEST = WAITS[WAITS.length - 1];
/** Wrong PINs in a row before the password is needed. */
export const PIN_TRIES = 5;

let current: Attempts | null = null;

async function attempts(): Promise<Attempts> {
  current ??= await loadAttempts();
  return current;
}

async function change(next: Partial<Attempts>): Promise<void> {
  current = {...(await attempts()), ...next};
  await saveAttempts(current);
}

/** Seconds until the next password can be tried. */
export async function secondsToWait(): Promise<number> {
  const {blockedUntil} = await attempts();
  return Math.min(LONGEST, Math.max(0, Math.ceil((blockedUntil - Date.now()) / 1000)));
}

export async function passwordFailed(): Promise<void> {
  const failures = (await attempts()).failures + 1;
  const wait = failures > FREE ? WAITS[Math.min(failures - FREE, WAITS.length) - 1] : 0;
  await change({failures, blockedUntil: wait ? Date.now() + wait * 1000 : 0});
}

/** The password was right, so the PIN can be used again too. */
export async function passwordSucceeded(): Promise<void> {
  const {failures, pins} = await attempts();
  if (failures || pins) await change({failures: 0, blockedUntil: 0, pins: 0});
}

/** How often a PIN can still be tried. */
export const pinTriesLeft = async () => Math.max(0, PIN_TRIES - (await attempts()).pins);

/** Counted before the PIN is checked, so closing the app in between does not help. */
export const pinTried = async () => change({pins: (await attempts()).pins + 1});
export const pinSucceeded = () => change({pins: 0});
