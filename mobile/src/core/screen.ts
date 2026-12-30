// Keeping the app out of screenshots, recordings and the list of recent apps.

import {allowScreenCaptureAsync, preventScreenCaptureAsync} from 'expo-screen-capture';

import {state} from './state';

/** As the settings say. It needs a window, so it is called again when there is one. */
export async function applyHiding(hide = state.options.hideScreen): Promise<void> {
  try {
    await (hide ? preventScreenCaptureAsync() : allowScreenCaptureAsync());
  } catch {
    // There is no window yet.
  }
}
