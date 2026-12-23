// Procedural generator for the idle terminal feed.
//
// The terminal is the application's resting state, so it must look alive and
// non-repetitive "forever". Rather than cycling a fixed list, every line is
// assembled from randomized verbs, subjects, statuses, hex ids, durations and
// occasional multi-frame progress bars — yielding effectively unbounded,
// realistic Linux-console output.

export type TerminalLineKind = "info" | "ok" | "warn" | "error" | "progress" | "muted";

export interface TerminalLine {
  id: number;
  kind: TerminalLineKind;
  text: string;
}

const VERBS = [
  "Checking",
  "Installing",
  "Updating",
  "Executing",
  "Verifying",
  "Compiling",
  "Loading",
  "Cleaning",
  "Generating",
  "Establishing",
  "Retrying",
  "Downloading",
  "Scanning",
  "Rotating",
  "Provisioning",
  "Resolving",
  "Synchronizing",
  "Indexing",
  "Flushing",
  "Negotiating",
  "Bootstrapping",
  "Refreshing",
  "Pruning",
  "Allocating",
  "Mounting",
];

const SUBJECTS = [
  "secure modules",
  "communication package",
  "relay connection",
  "secure runtime",
  "encrypted storage",
  "runtime dependency",
  "cryptographic provider",
  "relay signature",
  "secure queue",
  "session cache",
  "websocket tunnel",
  "background workers",
  "key material",
  "transport layer",
  "handshake table",
  "message buffer",
  "cipher suite",
  "checksum database",
  "network descriptors",
  "temporary cache",
  "peer directory",
  "entropy pool",
  "certificate chain",
  "socket registry",
  "sync manifest",
];

const OK_LINES = [
  "Synchronization completed.",
  "Retry successful.",
  "Package checksum verified.",
  "Temporary cache removed.",
  "Background task completed.",
  "Secure session established.",
  "Relay signature verified.",
  "Runtime executed successfully.",
  "Encrypted storage validated.",
  "Cryptographic provider loaded.",
  "Queue drained successfully.",
  "Handshake negotiated.",
  "Checkpoint committed.",
  "Module integrity confirmed.",
];

const WARN_LINES = [
  "Warning: relay latency above threshold.",
  "Warning: retry scheduled for pending task.",
  "Warning: cache nearing capacity.",
  "Warning: clock drift detected, compensating.",
  "Warning: connection pool saturated.",
  "Warning: degraded transport performance.",
  "Warning: stale descriptor reclaimed.",
];

const ERROR_LINES = [
  "Error: synchronization failed, retrying.",
  "Error: transient relay timeout.",
  "Error: checksum mismatch, re-downloading.",
  "Error: background task failed, requeueing.",
  "Error: handshake interrupted, backing off.",
  "Error: temporary socket reset.",
];

const PROCESSING = [
  "Processing queue entry",
  "Dispatching background job",
  "Reconciling session state",
  "Applying delta update",
  "Rebuilding secure index",
  "Sealing message envelope",
  "Committing journal segment",
];

let counter = 0;
const nextId = () => ++counter;

/** Factory used by the boot runner to create in-place-updatable lines. */
export function makeTerminalLine(kind: TerminalLineKind, text: string): TerminalLine {
  return { id: nextId(), kind, text };
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function hex(len: number): string {
  let out = "";
  const chars = "0123456789abcdef";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * 16)];
  return out;
}

export function progressBar(percent: number, width = 24): string {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filled = Math.round((clamped / 100) * width);
  return `[${"#".repeat(filled)}${"-".repeat(width - filled)}] ${String(clamped).padStart(3)}%`;
}

/** The single fixed banner shown once at the very top. */
export const BANNER = "user@terminalchat:~$ TerminalChat v1.0";

/** Build the next random terminal line. */
export function makeLine(): TerminalLine {
  const roll = Math.random();

  if (roll < 0.14) {
    return { id: nextId(), kind: "ok", text: pick(OK_LINES) };
  }
  if (roll < 0.2) {
    return { id: nextId(), kind: "warn", text: pick(WARN_LINES) };
  }
  if (roll < 0.25) {
    return { id: nextId(), kind: "error", text: pick(ERROR_LINES) };
  }
  if (roll < 0.34) {
    const pct = pick([12, 24, 37, 45, 58, 66, 73, 88, 95, 100]);
    return { id: nextId(), kind: "progress", text: progressBar(pct) };
  }
  if (roll < 0.44) {
    return {
      id: nextId(),
      kind: "muted",
      text: `${pick(PROCESSING)} #${hex(6)} (${randInt(2, 480)}ms)`,
    };
  }
  if (roll < 0.5) {
    return {
      id: nextId(),
      kind: "muted",
      text: `sha256:${hex(16)}… ${pick(["verified", "cached", "queued", "sealed"])}`,
    };
  }

  // Default: "<Verb> <subject>..." with an occasional trailing detail.
  const detail =
    Math.random() < 0.35 ? ` (rev ${hex(7)})` : Math.random() < 0.2 ? ` [${randInt(1, 64)} items]` : "";
  return {
    id: nextId(),
    kind: "info",
    text: `${pick(VERBS)} ${pick(SUBJECTS)}...${detail}`,
  };
}

/**
 * Randomized inter-line delay (ms) for the idle feed. Deliberately slow so the
 * console reads like a real machine doing work rather than dumping text.
 */
export function nextDelay(): number {
  return randInt(320, 1050);
}

// ===========================================================================
// Boot sequence
// ===========================================================================
//
// Played once whenever the terminal becomes visible. Mixes plain status lines
// with animated progress bars (install / download / update / initialize) so it
// feels like a real Linux startup rather than an instant text dump.

export type BootStep =
  | { type: "line"; kind: TerminalLineKind; text: string; pause?: number }
  | { type: "progress"; label: string; done?: string; pause?: number };

/** A short pause between plain boot lines (ms). */
export function bootLineDelay(): number {
  return randInt(180, 520);
}

/** Delay between progress-bar frames (ms). */
export function progressFrameDelay(): number {
  return randInt(45, 150);
}

/** Next progress increment (percent) — uneven so it never looks mechanical. */
export function progressIncrement(): number {
  return randInt(3, 13);
}

export const BOOT_SEQUENCE: readonly BootStep[] = [
  { type: "line", kind: "muted", text: "BIOS check ... ok", pause: 260 },
  { type: "line", kind: "muted", text: "Loading kernel 6.9.4-terminalchat ..." },
  { type: "line", kind: "ok", text: "[  OK  ] Reached target Basic System." },
  { type: "line", kind: "info", text: "Bringing up secure runtime environment ..." },
  { type: "progress", label: "Initializing cryptographic provider", done: "cryptographic provider ready." },
  { type: "line", kind: "ok", text: "[  OK  ] Mounted encrypted storage volume." },
  { type: "line", kind: "info", text: "Updating package index from secure mirror ..." },
  { type: "progress", label: "Downloading communication package", done: "communication package downloaded." },
  { type: "progress", label: "Installing secure messaging modules", done: "modules installed." },
  { type: "line", kind: "muted", text: "Resolving relay endpoints ..." },
  { type: "line", kind: "ok", text: "[  OK  ] Relay signature verified." },
  { type: "progress", label: "Updating transport layer", done: "transport layer up to date." },
  { type: "line", kind: "info", text: "Deriving session parameters ..." },
  { type: "progress", label: "Initializing message store", done: "message store initialized." },
  { type: "line", kind: "ok", text: "[  OK  ] Started websocket tunnel service." },
  { type: "line", kind: "ok", text: "[  OK  ] Reached target Secure Multi-User System." },
  { type: "line", kind: "muted", text: "Starting TerminalChat session daemon ..." },
];
