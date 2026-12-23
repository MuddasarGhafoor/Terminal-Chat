// Domain types shared by the desktop and mobile clients. These mirror the Rust
// data shapes (see proto/src/lib.rs and the desktop backend). Keeping them here
// means both clients agree on message status, presence, and theme values.

/** Message ticks map 1:1 to the numeric status stored locally on each device. */
export const STATUS = {
  PENDING: 0,
  SENT: 1, // ✓    receiver offline
  DELIVERED: 2, // ✓✓   receiver has the terminal open
  READ: 3, // ✓✓✓  receiver is inside the chat interface
} as const;

export type MessageStatus = (typeof STATUS)[keyof typeof STATUS];

/** Presence states shared with the relay protocol (SCREAMING_SNAKE_CASE wire). */
export type PresenceState = "OFFLINE" | "TERMINAL_OPEN" | "CHAT_ACTIVE";

export type Theme = "light" | "dark";

/** Direction of a message relative to the local device. */
export type MessageDirection = "in" | "out";

/** A decrypted message as held in memory / rendered by the UI. */
export interface Message {
  id: string;
  direction: MessageDirection;
  /** Raw stored content, still including any reply header (see messageText). */
  content: string;
  timestamp: number; // ms since epoch
  status: MessageStatus;
  /** The text was changed after sending. */
  edited: boolean;
  /** Deleted for both people; the content is empty. */
  deleted: boolean;
}

/** The peer's live status, shown in the top bar. */
export interface PeerStatus {
  state: PresenceState;
  lastSeen: number | null;
  connected: boolean;
}
