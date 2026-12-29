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

/** "terminal" shows the chat as lines of a console, the others as bubbles. */
export type Theme = "terminal" | "dark" | "light";
export const THEMES: readonly Theme[] = ["terminal", "dark", "light"];

export type Accent = "green" | "blue" | "teal" | "purple" | "pink" | "orange";
export const ACCENTS: readonly Accent[] = ["green", "blue", "teal", "purple", "pink", "orange"];

/** Text sizes of the chat, with the factor each one stands for. */
export const TEXT_SIZES = { small: 0.9, normal: 1, large: 1.15, huge: 1.35 } as const;
export type TextSize = keyof typeof TEXT_SIZES;

/** What a line of the terminal view starts with, see linePrefix. On the phone only. */
export type LineStyle = "path" | "short";
export const LINE_STYLES: readonly LineStyle[] = ["path", "short"];

/** How times are written: 6:06 PM or 18:06. */
export type Clock = "12" | "24";
export const CLOCKS: readonly Clock[] = ["12", "24"];

/** What tells that a message arrived: one to three ticks, or a dot in three colours. */
export type TickStyle = "ticks" | "dots";
export const TICK_STYLES: readonly TickStyle[] = ["ticks", "dots"];

/** What can be left out beside the messages. "marks" are edited, pinned and starred. */
export type Part = "time" | "ticks" | "reactions" | "marks";
export const PARTS: readonly Part[] = ["time", "ticks", "reactions", "marks"];

/** How the chat looks on one device. */
export interface Look {
  theme: Theme;
  accent: Accent;
  textSize: TextSize;
  lineStyle: LineStyle;
  clock: Clock;
  tickStyle: TickStyle;
  hidden: readonly Part[];
  /** Time and ticks (the dot) that are at the right edge of a line in the terminal view,
      instead of before the name. On the desktop only. */
  atRight: readonly Part[];
}
export const DEFAULT_LOOK: Look = {
  theme: "terminal",
  accent: "green",
  textSize: "normal",
  lineStyle: "path",
  clock: "12",
  tickStyle: "ticks",
  hidden: [],
  atRight: [],
};

/** The value when it is one of the choices, or else the fallback. */
export function oneOf<T extends string>(choices: readonly T[], value: unknown, fallback: T): T {
  return choices.includes(value as T) ? (value as T) : fallback;
}

/** Offered first when reacting to a message. */
export const QUICK_REACTIONS: readonly string[] = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

/** Saved as "time,ticks". */
const partsFrom = (saved: unknown) => PARTS.filter((part) => String(saved ?? "").split(",").includes(part));

/** Read a saved look; anything unknown becomes the default. */
export function lookFrom(saved: Partial<Record<keyof Look, unknown>>): Look {
  return {
    theme: oneOf(THEMES, saved.theme, DEFAULT_LOOK.theme),
    accent: oneOf(ACCENTS, saved.accent, DEFAULT_LOOK.accent),
    textSize: oneOf(Object.keys(TEXT_SIZES) as TextSize[], saved.textSize, DEFAULT_LOOK.textSize),
    lineStyle: oneOf(LINE_STYLES, saved.lineStyle, DEFAULT_LOOK.lineStyle),
    clock: oneOf(CLOCKS, saved.clock, DEFAULT_LOOK.clock),
    tickStyle: oneOf(TICK_STYLES, saved.tickStyle, DEFAULT_LOOK.tickStyle),
    hidden: partsFrom(saved.hidden),
    atRight: partsFrom(saved.atRight),
  };
}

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
  myReaction: string | null;
  peerReaction: string | null;
  /** Pinned for both people. */
  pinned: boolean;
  /** Starred on this device only. */
  starred: boolean;
  /** The file it announces is on this device. Desktop only so far. */
  fileHere?: boolean;
  fileState?: FileState;
}

/** What happens with the file of a message, as stored on each device. */
export const FILE_STATE = {
  GO: 0, // it moves as soon as both people are online
  HOLD: 1, // it waits for a click here: it is big, or it was paused
  ARRIVED: 2, // your own file: the other person has it
  GONE: 3, // it will never move: the sender has it no longer, or it was removed unseen
} as const;
export type FileState = (typeof FILE_STATE)[keyof typeof FILE_STATE];

/** The peer's live status, shown in the top bar. */
export interface PeerStatus {
  state: PresenceState;
  lastSeen: number | null;
  connected: boolean;
}
