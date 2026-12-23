// Types of the Rust IPC surface (src-tauri/src/commands.rs), plus the message
// types shared with the mobile app.

import type { Message, MessageStatus, PresenceState, Theme } from "@shared/types";

export * from "@shared/types";

export interface Bootstrap {
  configured: boolean;
  /** Fresh install without an account. */
  needsSetup: boolean;
  configError: string | null;
  shortcutRegistered: boolean;
  appVersion: string;
}

export interface LoginResult {
  username: string;
  peerUsername: string;
  theme: Theme | null;
  peerPresence: PresenceState;
  connected: boolean;
}

/** One page of history, oldest first. */
export interface MessagePage {
  messages: Message[];
  hasMore: boolean;
}

export interface DeviceOptions {
  closeToTray: boolean;
  startWithSystem: boolean;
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
