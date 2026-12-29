// Staying connected while the app is not on screen, so new messages are announced.
//
// The work is done by a small service of our own (modules/terminalchat-background). It
// is only in the installed app. In AppBeam everything else works, but Android stops the
// connection some time after the app has left the screen.

import native from '../../modules/terminalchat-background';
import {retryNow} from './exchange';
import {state} from './state';

/** The task that keeps the app going, see index.ts. */
export const BACKGROUND_TASK = 'TerminalChatConnection';

export const hasBackground = native !== null;

native?.addListener('onWake', retryNow);

/** Start or stop it, as the settings say. */
export function applyBackground(): void {
  if (state.options.background && state.account) native?.start();
  else native?.stop();
}

export const isUnlimited = () => native?.isUnlimited() ?? true;
export const askUnlimited = () => native?.askUnlimited();
