import {NativeModule, requireOptionalNativeModule} from 'expo';

declare class TerminalChatBackground extends NativeModule<{
  /** The network changed, or it is time to look whether the connection still works. */
  onWake: () => void;
}> {
  /** Keep the app connected while it is not on screen, also after a restart of the phone. */
  start(): void;
  stop(): void;
  /** Whether Android lets the app run without saving battery on it. */
  isUnlimited(): boolean;
  /** Ask the person to allow that. */
  askUnlimited(): void;
}

/** Null where the app runs without its own native part, such as in AppBeam. */
export default requireOptionalNativeModule<TerminalChatBackground>('TerminalChatBackground');
