// TerminalChat wire protocol - the exact JSON frames exchanged with the relay.
//
// This is a faithful TypeScript mirror of `proto/src/lib.rs`. The Rust side
// serializes enums with `#[serde(tag = "type", rename_all = "snake_case")]` and
// `PresenceState` as SCREAMING_SNAKE_CASE, so the field names and tag values
// below MUST match byte-for-byte. `Envelope` has no rename, so its fields keep
// their snake_case Rust names (notably `sent_at`).
//
// Both clients (desktop via Rust, mobile via TypeScript) speak this protocol;
// keeping the definition here guarantees they cannot drift apart.

import type { PresenceState } from "./types";

/**
 * Protocol version. Must equal `PROTOCOL_VERSION` in proto/src/lib.rs.
 * v2: `hello` carries a stable `device_id` for per-device store-and-forward.
 */
export const PROTOCOL_VERSION = 2;

/** Hard cap for plaintext message length (characters), enforced client-side. */
export const MAX_MESSAGE_CHARS = 8_000;

/** Extra room for the hidden reply / edit header in front of the text. */
export const MAX_HEADER_CHARS = 256;

/** Hard cap for a single WebSocket frame accepted by the relay (bytes). */
export const MAX_FRAME_BYTES = 256 * 1024;

/**
 * "I am typing", sent as a read receipt for a message with this id. See
 * `TYPING_ID` in proto/src/lib.rs.
 */
export const TYPING_ID = "typing";

/** Ids that start with this carry what two apps need to connect directly. */
export const SIGNAL_PREFIX = "signal:";

/** An end-to-end encrypted message envelope. `nonce`/`ciphertext` are base64. */
export interface Envelope {
  /** UUIDv4 assigned by the sender; stable across retries. */
  id: string;
  /** Base64-encoded 96-bit AES-GCM nonce. */
  nonce: string;
  /** Base64-encoded ciphertext (AES-256-GCM, includes the auth tag). */
  ciphertext: string;
  /** Sender wall-clock timestamp, milliseconds since the Unix epoch. */
  sent_at: number;
}

/** Frames sent from a client to the relay. */
export type ClientFrame =
  | { type: "hello"; version: number; username: string; token: string; device_id: string }
  | { type: "ready" }
  | { type: "presence"; state: PresenceState }
  | { type: "send"; to: string; envelope: Envelope }
  | { type: "read_ack"; to: string; ids: string[] }
  | { type: "stored"; ids: string[] }
  | { type: "ping" };

/** Frames sent from the relay to a client. */
export type ServerFrame =
  | { type: "welcome"; version: number; peer_username: string; peer_presence: PresenceState; relay_id?: string }
  | { type: "error"; code: string; message: string }
  | { type: "receipt"; id: string }
  | { type: "message"; from: string; envelope: Envelope }
  | { type: "delivered"; ids: string[] }
  | { type: "read"; ids: string[]; from: string }
  | { type: "peer_presence"; state: PresenceState }
  | { type: "notify" }
  | { type: "pong" };

/** The `type` tag of every server frame, for exhaustive handling. */
export type ServerFrameType = ServerFrame["type"];

/** Serialize a client frame to the exact JSON the relay expects. */
export function encodeClientFrame(frame: ClientFrame): string {
  return JSON.stringify(frame);
}

/**
 * Parse a relay frame. Returns null for anything malformed or unrecognized so
 * callers can ignore junk without throwing (the desktop client does the same).
 */
export function parseServerFrame(text: string): ServerFrame | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const type = (value as { type?: unknown }).type;
  if (typeof type !== "string") return null;
  switch (type as ServerFrameType) {
    case "welcome":
    case "error":
    case "receipt":
    case "message":
    case "delivered":
    case "read":
    case "peer_presence":
    case "notify":
    case "pong":
      return value as ServerFrame;
    default:
      return null;
  }
}
