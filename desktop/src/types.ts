// Types of the Rust IPC surface (src-tauri/src/commands.rs), plus the message
// types shared with the mobile app.

import type { Message, MessageStatus, PresenceState } from "@shared/types";

export * from "@shared/types";

export interface Bootstrap {
  configured: boolean;
  /** Fresh install without an account. */
  needsSetup: boolean;
  configError: string | null;
  /** Whose install this is. */
  username: string | null;
  appVersion: string;
  /** Begin with made-up console output instead of the start screen. */
  decoyTerminal: boolean;
  /** The account came with the installer, which was made for one person. */
  builtIn: boolean;
}

export interface LoginResult {
  username: string;
  peerUsername: string;
  /** What was saved about the look, see shared/looks.ts. */
  look: Record<string, string>;
  /** The first message that came in since the chat was last open. */
  firstUnreadId: string | null;
  unreadCount: number;
  peerPresence: PresenceState;
  connected: boolean;
  /** Messages that wait because the relay is full. */
  waiting: number;
}

/** One page of history, oldest first. */
export interface MessagePage {
  messages: Message[];
  hasMore: boolean;
}

/** The key that locks the chat at once, by its `KeyboardEvent.key` name. */
export type PanicKey = "Off" | "F6" | "F7" | "F8" | "F9" | "Pause";

export interface DeviceOptions {
  closeToTray: boolean;
  /** Locking Windows locks the chat too. */
  lockWithSystem: boolean;
  startWithSystem: boolean;
  /** Keep the window out of screenshots, recordings and screen sharing. */
  hideFromCapture: boolean;
  /** Show made-up console output instead of the start screen. */
  decoyTerminal: boolean;
  autoBackup: boolean;
  /** When the newest automatic backup was made. */
  lastBackup: number | null;
  panicKey: PanicKey;
  /** There is a PIN for the locked chat. */
  pin: boolean;
}

export interface NewAccounts {
  username: string;
  password: string;
  peerUsername: string;
  peerPassword: string;
  relayUrl: string;
}

/** What the composer will do with its text, besides sending a new message. */
export interface ComposeTarget {
  kind: "reply" | "edit";
  message: Message;
}

/** Payload of the tc:status event (outgoing status upgrades). */
export interface StatusEvent {
  ids: string[];
  status: MessageStatus;
}

/** Payload of the tc:connection event. */
export interface ConnectionEvent {
  connected: boolean;
}

/** Payload of the tc:peer-presence event. */
export interface PeerPresenceEvent {
  state: PresenceState;
  lastSeen: number | null;
}
