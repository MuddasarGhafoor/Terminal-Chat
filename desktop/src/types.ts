// Shared TypeScript types mirroring the Rust IPC surface (src-tauri/src/commands.rs).
// Kept in one place so the whole frontend agrees on the contract.

/** Application modes. The app boots into "terminal" and never auto-opens chat. */
export type Mode = "terminal" | "auth" | "loading" | "chat";

/** Message ticks map 1:1 to the numeric status stored in SQLite. */
export const STATUS = {
  PENDING: 0,
  SENT: 1, // ✓    receiver offline
  DELIVERED: 2, // ✓✓   receiver has the terminal open
  READ: 3, // ✓✓✓  receiver is inside the chat interface
} as const;

export type MessageStatus = (typeof STATUS)[keyof typeof STATUS];

/** Presence states shared with the relay protocol. */
export type PresenceState = "OFFLINE" | "TERMINAL_OPEN" | "CHAT_ACTIVE";

export type Theme = "light" | "dark";

export interface Bootstrap {
  configured: boolean;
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

export interface Message {
  id: string;
  direction: "in" | "out";
  content: string;
  timestamp: number; // ms since epoch
  status: MessageStatus;
}

export interface PeerStatus {
  state: PresenceState;
  lastSeen: number | null;
  connected: boolean;
}

export interface DevInfo {
  appVersion: string;
  protocolVersion: number;
  configDir: string | null;
  relayUrl: string | null;
  dbPath: string | null;
  connected: boolean;
  localUsername: string | null;
  peerUsername: string | null;
  localPresence: PresenceState;
  peerPresence: PresenceState;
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
