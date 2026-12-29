// The lines of the decoy terminal. They are put together at random, so they never
// repeat in a way that shows. Nothing here says anything about the real computer.

export type FeedKind = "plain" | "ok" | "warn" | "error" | "progress" | "muted";

export interface FeedLine {
  kind: FeedKind;
  text: string;
}

type BootStep = { kind: Exclude<FeedKind, "progress">; text: string } | { kind: "progress"; text: string; done: string };

export const BANNER = "user@localhost:~$ journalctl --follow";

export const BOOT_STEPS: readonly BootStep[] = [
  { kind: "muted", text: "BIOS check ... ok" },
  { kind: "muted", text: "Loading kernel 6.9.4-generic ..." },
  { kind: "ok", text: "[  OK  ] Reached target Basic System." },
  { kind: "plain", text: "Bringing up runtime environment ..." },
  { kind: "progress", text: "Initializing cryptographic provider", done: "Cryptographic provider ready." },
  { kind: "ok", text: "[  OK  ] Mounted storage volume." },
  { kind: "plain", text: "Updating package index from mirror ..." },
  { kind: "progress", text: "Downloading runtime package", done: "Runtime package downloaded." },
  { kind: "progress", text: "Installing kernel modules", done: "Modules installed." },
  { kind: "muted", text: "Resolving endpoints ..." },
  { kind: "progress", text: "Updating transport layer", done: "Transport layer up to date." },
  { kind: "progress", text: "Initializing journal store", done: "Journal store initialized." },
  { kind: "ok", text: "[  OK  ] Reached target Multi-User System." },
  { kind: "muted", text: "Starting user session daemon ..." },
];

const VERBS =
  "Checking Installing Updating Executing Verifying Compiling Loading Cleaning Generating Downloading Scanning Rotating Provisioning Resolving Synchronizing Indexing Flushing Negotiating Refreshing Pruning Allocating Mounting".split(
    " "
  );
const SUBJECTS =
  "runtime package|storage volume|runtime dependency|cryptographic provider|task queue|session cache|network tunnel|background workers|key material|transport layer|handshake table|page buffer|cipher suite|checksum database|network descriptors|temporary cache|service directory|entropy pool|certificate chain|socket registry|sync manifest".split(
    "|"
  );
const OK =
  "Synchronization completed.|Retry successful.|Package checksum verified.|Temporary cache removed.|Background task completed.|Runtime executed successfully.|Storage validated.|Queue drained successfully.|Handshake negotiated.|Checkpoint committed.|Module integrity confirmed.".split(
    "|"
  );
const WARNINGS =
  "latency above threshold.|retry scheduled for pending task.|cache nearing capacity.|clock drift detected, compensating.|connection pool saturated.|stale descriptor reclaimed.".split(
    "|"
  );
const ERRORS =
  "synchronization failed, retrying.|transient network timeout.|checksum mismatch, downloading again.|background task failed, requeueing.|handshake interrupted, backing off.|temporary socket reset.".split(
    "|"
  );
const JOBS =
  "Processing queue entry|Dispatching background job|Reconciling session state|Applying delta update|Rebuilding index|Sealing archive segment|Committing journal segment".split(
    "|"
  );

const between = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = <T>(list: readonly T[]): T => list[between(0, list.length - 1)];
const hex = (length: number) => Array.from({ length }, () => between(0, 15).toString(16)).join("");

/** Uneven, so it does not look like a machine made it. */
export const pauseMs = between;

export function progressBar(percent: number): string {
  const done = Math.min(100, percent);
  const filled = Math.round((done / 100) * 24);
  return `[${"#".repeat(filled)}${"-".repeat(24 - filled)}] ${String(done).padStart(3)}%`;
}

/** The next line of the log. */
export function logLine(): FeedLine {
  const roll = Math.random();
  if (roll < 0.14) return { kind: "ok", text: pick(OK) };
  if (roll < 0.2) return { kind: "warn", text: `Warning: ${pick(WARNINGS)}` };
  if (roll < 0.24) return { kind: "error", text: `Error: ${pick(ERRORS)}` };
  if (roll < 0.31) return { kind: "progress", text: progressBar(between(5, 100)) };
  if (roll < 0.42) return { kind: "muted", text: `${pick(JOBS)} #${hex(6)} (${between(2, 480)}ms)` };
  if (roll < 0.49) return { kind: "muted", text: `sha256:${hex(16)}… ${pick(["verified", "cached", "queued", "sealed"])}` };
  const detail = pick(["", "", ` (rev ${hex(7)})`, ` [${between(1, 64)} items]`]);
  return { kind: "plain", text: `${pick(VERBS)} ${pick(SUBJECTS)}...${detail}` };
}
