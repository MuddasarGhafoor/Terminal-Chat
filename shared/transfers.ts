// Moves files directly between the two apps, never through the relay.
//
// Whoever is missing a file fetches it: its app looks up what it wants, opens a
// direct connection (WebRTC) to the other app and asks for one file after the
// other. The app that has the files only answers. The relay carries nothing but the
// few lines both need to find each other, sealed like a message ("signals").
//
//     fetching app                         app with the file
//     ready ->                          <- ready              (both are logged in)
//     offer, file id ->                 <- answer             (now connected directly)
//     {get, from} ->                    <- blocks ... {end}
//     {got} ->                                                (after each piece is stored)
//
// The blocks are sealed; the backend checks each one before it is kept, so an
// interrupted file goes on where it stopped. All this runs from the first login on,
// also while the chat is locked or the window is closed to the tray.

import { parseMessageContent } from "./messageText";
import { FILE_STATE, type Message, type PeerStatus, type PresenceState } from "./types";

/** What the app around it has to offer. */
export interface TransferApp {
  api: {
    sendSignal: (text: string) => Promise<unknown>;
    getPeerStatus: () => Promise<PeerStatus>;
    /** Files that should come here now, and how many bytes each has to move. */
    wantedFiles: () => Promise<{ id: string; total: number }[]>;
    offeredFile: (id: string) => Promise<{ known: boolean; here: boolean; paused: boolean; total: number }>;
    readFile: (id: string, from: number, length: number) => Promise<ArrayBuffer>;
    arrivedBytes: (id: string) => Promise<number>;
    writeFile: (id: string, from: number, part: Uint8Array) => Promise<unknown>;
    finishFile: (id: string) => Promise<unknown>;
    setFileStep: (id: string, step: "go" | "hold" | "gone") => Promise<unknown>;
  };
  on: {
    signal: (listener: (text: string) => void) => unknown;
    connection: (listener: (event: { connected: boolean }) => void) => unknown;
    peerPresence: (listener: (event: { state: PresenceState }) => void) => unknown;
    message: (listener: (message: Message) => void) => unknown;
    updated: (listener: (message: Message) => void) => unknown;
  };
  errorText: (err: unknown) => string;
  uuid: () => string;
  /** A new WebRTC connection. */
  connection: (config: RTCConfiguration) => RTCPeerConnection;
  /** Connections for something that is no file, such as a live location: who serves this
      id, or null. What it returns is called when the connection ends. */
  other?: (id: string) => ((channel: RTCDataChannel) => () => void) | null;
}

let app: TransferApp;

/** Public servers that tell an app its address on the internet. They see no files. */
const ICE_SERVERS = [{ urls: "stun:stun.cloudflare.com:3478" }, { urls: "stun:stun.l.google.com:19302" }];

/** One sealed block, which is also one message between the apps. */
const BLOCK = 64 * 1024;
/** Read, stored and confirmed at once. */
const PIECE = 16 * BLOCK;
/** Sent at most this far ahead of what the other app has stored. */
const WINDOW = 16 * PIECE;
/** Kept waiting in the connection. */
const BUFFER = 4 * PIECE;

const GATHER_MS = 3000;
const ANSWER_MS = 15_000;
const OPEN_MS = 20_000;
/** Nothing came for this long: the connection is dead. */
const SILENCE_MS = 30_000;
/** The connection stays open for the next file. */
const LINGER_MS = 30_000;
/** Another device may have the file, so one without it answers later. */
const NOT_HERE_MS = 4000;
const RETRY_MS = [3000, 15_000, 30_000, 60_000, 120_000, 300_000];

type Signal =
  | { kind: "ready"; run: string; ask?: boolean }
  | { kind: "offer"; link: string; file: string; sdp: string }
  | { kind: "answer"; link: string; sdp: string };

/** Tells one start of the app from another. */
let run = "";

type Order = { get: string; from: number } | { got: number } | { stop: string };
interface End {
  end: string;
  /** "elsewhere": another device of that person has it. */
  why?: "gone" | "paused" | "elsewhere";
}

// ---- What the screen shows ------------------------------------------------------

export interface Activity {
  /** The part of the file that is there, from 0 to 1; null while it does not move. */
  part: number | null;
  /** No direct connection is possible at the moment. */
  blocked?: boolean;
  /** The other person has paused it, or the device they use does not have it. */
  waits?: "paused" | "elsewhere";
  /** What went wrong on this computer. */
  problem?: string;
}

/** Whether the other app can exchange files right now. Without the relay
 *  ("unconnected") nobody can tell. */
export type PeerState = "unconnected" | "offline" | "locked" | "ready";

const activities = new Map<string, Activity>();
let peerState: PeerState = "unconnected";
const listeners = new Set<() => void>();
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const changed = () => listeners.forEach((listener) => listener());

function show(id: string, activity: Activity | null) {
  if (activity) activities.set(id, activity);
  else if (!activities.delete(id)) return;
  changed();
}

export const activityOf = (id: string) => activities.get(id);
export const currentPeerState = () => peerState;
/** Some file is moving, so others wait for their turn. */
export const isMoving = () => [...activities.values()].some(({ part }) => part !== null);

// ---- Connecting -------------------------------------------------------------------

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function within<T>(ms: number, promise: Promise<T>, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(what)), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

const signal = (message: Signal) => app.api.sendSignal(JSON.stringify(message)).catch(() => undefined);

/** Collect the addresses of this app, so one signal in each direction is enough. */
async function described(pc: RTCPeerConnection, description: RTCSessionDescriptionInit): Promise<string> {
  const complete = new Promise<void>((resolve) => {
    pc.addEventListener("icegatheringstatechange", () => pc.iceGatheringState === "complete" && resolve());
  });
  await pc.setLocalDescription(description);
  await Promise.race([complete, sleep(GATHER_MS)]);
  return pc.localDescription!.sdp;
}

/** Give up a connection that broke, which the channel alone does not always tell. */
function watch(pc: RTCPeerConnection, onEnd: () => void) {
  pc.addEventListener("connectionstatechange", () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed") onEnd();
  });
}

/** Answers to our offers, by the id of the connection. */
const answers = new Map<string, (sdp: string) => void>();

/** An open connection, from the side that fetches. */
export class Link {
  private waiting: (string | ArrayBuffer)[] = [];
  private wake: (() => void) | null = null;
  open = true;

  constructor(
    private pc: RTCPeerConnection,
    private channel: RTCDataChannel
  ) {
    channel.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      this.waiting.push(e.data);
      this.wake?.();
    };
    channel.onclose = () => this.close();
    watch(pc, () => this.close());
  }

  /** Connect for a file, or for something else the other app has. */
  static async to(file: string): Promise<Link> {
    const pc = app.connection({ iceServers: ICE_SERVERS });
    const id = app.uuid();
    try {
      const channel = pc.createDataChannel("files");
      channel.binaryType = "arraybuffer";
      const opened = new Promise<void>((resolve, reject) => {
        channel.onopen = () => resolve();
        watch(pc, () => reject(new Error("no direct connection")));
      });
      // It can fail before anybody waits for it.
      opened.catch(() => undefined);
      const answer = new Promise<string>((resolve) => answers.set(id, resolve));
      const sdp = await described(pc, await pc.createOffer());
      await signal({ kind: "offer", link: id, file, sdp });
      await pc.setRemoteDescription({ type: "answer", sdp: await within(ANSWER_MS, answer, "no answer") });
      const link = new Link(pc, channel);
      await within(OPEN_MS, opened, "no direct connection");
      return link;
    } catch (err) {
      pc.close();
      throw err;
    } finally {
      answers.delete(id);
    }
  }

  send(order: Order) {
    if (this.channel.readyState === "open") this.channel.send(JSON.stringify(order));
  }

  /** The next thing the other app sends. */
  async next(): Promise<string | ArrayBuffer> {
    if (!this.waiting.length && this.open) {
      await within(SILENCE_MS, new Promise<void>((resolve) => (this.wake = resolve)), "silence");
    }
    const next = this.waiting.shift();
    if (next === undefined) throw new Error("the connection ended");
    return next;
  }

  close() {
    this.open = false;
    this.pc.close();
    this.wake?.();
  }
}

// ---- Fetching ----------------------------------------------------------------------

/** Files to stop fetching at once. */
const stopping = new Set<string>();
/** Not to be had until the other app says that it is ready (again). */
const waiting = new Set<string>();
let fetching = false;
/** The connection that fetches. */
let link: Link | null = null;
let failures = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
/** Ends the wait for something new to do. */
let poke: (() => void) | null = null;

function join(pieces: ArrayBuffer[], size: number): Uint8Array {
  const whole = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    whole.set(new Uint8Array(piece), at);
    at += piece.byteLength;
  }
  return whole;
}

/** Fetch one file, or go on where it stopped. */
async function fetchFile(from: Link, id: string, total: number) {
  stopping.delete(id);
  let at = await app.api.arrivedBytes(id);
  const moved = () => show(id, { part: total ? at / total : 1 });
  moved();
  if (at < total) {
    from.send({ get: id, from: at });
    let pieces: ArrayBuffer[] = [];
    let size = 0;
    let stopped = false;
    const stop = () => {
      stopped = true;
      from.send({ stop: id });
    };
    // Every order is answered with one end, whatever happens before it.
    for (;;) {
      const next = await from.next();
      if (typeof next === "string") {
        const { end, why } = JSON.parse(next) as End;
        if (end !== id) continue;
        if (why === "gone") await app.api.setFileStep(id, "gone").catch(() => undefined);
        if (why === "paused" || why === "elsewhere") {
          waiting.add(id);
          show(id, { part: null, waits: why });
          return;
        }
        break;
      }
      if (stopped) continue;
      pieces.push(next);
      size += next.byteLength;
      if (size >= PIECE || at + size >= total) {
        try {
          await app.api.writeFile(id, at, join(pieces, size));
          at += size;
          from.send({ got: at });
          moved();
        } catch (err) {
          stop();
          await failed(id, err);
        }
        pieces = [];
        size = 0;
      }
      if (!stopped && stopping.has(id)) stop();
    }
  }
  if (at >= total && !stopping.has(id)) await app.api.finishFile(id).catch((err) => failed(id, err));
  if (!activities.get(id)?.problem) show(id, null);
}

/** Keeping the file did not work. It would fail again in the same way, so the next
 *  try waits for a click. */
const failed = (id: string, err: unknown) =>
  app.api.setFileStep(id, "hold").then(
    () => show(id, { part: null, problem: app.errorText(err) }),
    () => show(id, null) // deleted in the meantime
  );

async function wantedNow() {
  return (await app.api.wantedFiles()).filter(({ id }) => !waiting.has(id));
}

/** Fetch everything that is wanted, as long as the other app is there. */
async function fetchAll() {
  if (fetching || peerState !== "ready") return;
  fetching = true;
  clearTimeout(retry);
  let wanted: { id: string; total: number }[] = [];
  try {
    wanted = await wantedNow();
    if (!wanted.length) return;
    link = await Link.to(wanted[0].id);
    failures = 0;
    for (const { id } of wanted) if (activities.get(id)?.blocked) show(id, null);
    while (link.open) {
      const next: { id: string; total: number } | undefined = wanted.shift();
      if (next) {
        await fetchFile(link, next.id, next.total);
      } else {
        // Everything is here. Stay for a while, more may follow.
        const more = new Promise<void>((resolve) => (poke = resolve));
        wanted = await wantedNow();
        if (!wanted.length) {
          let over = false;
          await Promise.race([more, sleep(LINGER_MS).then(() => (over = true))]);
          wanted = await wantedNow();
          if (over && !wanted.length) return;
        }
      }
    }
    // It broke; go on with a new one soon.
    again(1);
  } catch {
    const blocked = !link;
    again(blocked ? ++failures : 1);
    for (const { id } of await app.api.wantedFiles().catch(() => [])) {
      show(id, blocked && failures > 1 ? { part: null, blocked: true } : null);
    }
  } finally {
    poke = null;
    link?.close();
    link = null;
    fetching = false;
  }
}

function again(attempt: number) {
  clearTimeout(retry);
  retry = setTimeout(() => void fetchAll(), RETRY_MS[Math.min(attempt, RETRY_MS.length) - 1]);
}

/** Something may have to be fetched now. */
function wake() {
  if (fetching) poke?.();
  else void fetchAll();
}

// ---- Handing over --------------------------------------------------------------------

/** What is being sent right now; at most one file for each connection. */
interface Sending {
  id: string;
  total: number;
  /** Stored by the other app. */
  got: number;
  stopped: boolean;
}

/** Returns whether everything was sent. */
async function sendFile(channel: RTCDataChannel, sending: Sending, from: number, moved: () => Promise<void>) {
  const { id } = sending;
  const { known, here, paused, total } = await app.api.offeredFile(id);
  sending.total = total;
  let why: End["why"] = !known ? "gone" : !here ? "elsewhere" : paused ? "paused" : undefined;
  let at = from;
  while (!why && at < total && !sending.stopped && channel.readyState === "open") {
    const piece = await app.api.readFile(id, at, Math.min(PIECE, total - at));
    // Closed or stopped while it was read.
    if (channel.readyState !== "open" || !piece.byteLength) break;
    for (let i = 0; i < piece.byteLength; i += BLOCK) {
      channel.send(new Uint8Array(piece, i, Math.min(BLOCK, piece.byteLength - i)));
    }
    at += piece.byteLength;
    while (
      channel.readyState === "open" &&
      !sending.stopped &&
      (channel.bufferedAmount > BUFFER || at - sending.got > WINDOW)
    ) {
      await moved();
    }
    if ((await app.api.offeredFile(id)).paused) why = "paused";
  }
  if (channel.readyState === "open") channel.send(JSON.stringify({ end: id, why } satisfies End));
  return at >= total && !why;
}

/** Serve what the other app asks for. Returns what to do when the connection ends. */
function handOver(channel: RTCDataChannel): () => void {
  channel.binaryType = "arraybuffer";
  channel.bufferedAmountLowThreshold = BUFFER / 2;
  let current: Sending | null = null;
  let goOn = () => {};
  const moved = () => new Promise<void>((resolve) => (goOn = resolve));
  channel.onbufferedamountlow = () => goOn();
  channel.onmessage = async (e: MessageEvent<string>) => {
    const order = JSON.parse(e.data) as Order;
    if ("get" in order) {
      const sending: Sending = { id: order.get, total: 0, got: order.from, stopped: false };
      current = sending;
      let sent = false;
      try {
        sent = await sendFile(channel, sending, order.from, moved);
      } catch {
        // The file cannot be read any more, for example because it was deleted.
        if (channel.readyState === "open") channel.send(JSON.stringify({ end: order.get, why: "gone" } satisfies End));
      }
      // When all is sent, the rest is still being stored: see `noticed`.
      if (!sent && current === sending) {
        current = null;
        show(order.get, sending.stopped ? { part: null, waits: "paused" } : null);
      }
    } else if ("got" in order && current) {
      current.got = order.got;
      if (current.total) show(current.id, { part: order.got / current.total });
      goOn();
    } else if ("stop" in order && current?.id === order.stop) {
      current.stopped = true;
      goOn();
    }
  };
  return () => {
    if (current) show(current.id, null);
    current = null;
    goOn();
  };
}

async function answerOffer({ link, file, sdp }: Extract<Signal, { kind: "offer" }>) {
  const other = app.other?.(file) ?? null;
  const here = !other && (await app.api.offeredFile(file)).here;
  if (!here && !other) await sleep(NOT_HERE_MS);
  const pc = app.connection({ iceServers: ICE_SERVERS });
  let opened = false;
  const giveUp = setTimeout(() => {
    if (opened) return;
    pc.close();
    // A later try may have worked in the meantime.
    if (here && !activities.has(file)) show(file, { part: null, blocked: true });
  }, GATHER_MS + ANSWER_MS + OPEN_MS);
  pc.ondatachannel = (e) => {
    opened = true;
    clearTimeout(giveUp);
    if (activities.get(file)?.blocked) show(file, null);
    const ended = (other ?? handOver)(e.channel);
    const end = () => {
      pc.close();
      ended();
    };
    e.channel.addEventListener("close", end);
    watch(pc, end);
  };
  try {
    await pc.setRemoteDescription({ type: "offer", sdp });
    await signal({ kind: "answer", link, sdp: await described(pc, await pc.createAnswer()) });
  } catch {
    clearTimeout(giveUp);
    pc.close();
  }
}

// ---- Both people being there ------------------------------------------------------------

function setPeer(next: PeerState) {
  if (next === peerState) return;
  peerState = next;
  if (next === "ready") wake();
  else clearTimeout(retry);
  changed();
}

/** The relay knows whether the other app runs, but only it can say that it is
 *  logged in and able to exchange files. */
function peerSeen(connected: boolean, state: PresenceState) {
  if (!connected) setPeer("unconnected");
  else if (state === "OFFLINE") setPeer("offline");
  else if (peerState !== "ready") {
    setPeer("locked");
    void signal({ kind: "ready", run, ask: true });
  }
}

function onSignal(text: string) {
  const message = JSON.parse(text) as Signal;
  switch (message.kind) {
    case "ready":
      if (message.ask) void signal({ kind: "ready", run });
      if (!runs.has(message.run)) {
        runs.add(message.run);
        // It was started again, so nobody is at the other end any more. That
        // would take half a minute to notice.
        link?.close();
      }
      for (const id of waiting) show(id, null);
      waiting.clear();
      failures = 0;
      setPeer("ready");
      wake();
      break;
    case "offer":
      void answerOffer(message).catch(() => undefined);
      break;
    case "answer":
      answers.get(message.link)?.(message.sdp);
      break;
  }
}

/** The starts of the other app that were seen. */
const runs = new Set<string>();

let started = false;

/** Begin after the first login. Everything goes on until the app closes. */
export function startTransfers(around: TransferApp) {
  if (started) return;
  started = true;
  app = around;
  run = app.uuid();
  let connected = false;
  void Promise.all([
    app.on.signal(onSignal),
    app.on.connection((event) => {
      connected = event.connected;
      if (!connected) peerSeen(false, "OFFLINE");
    }),
    app.on.peerPresence(({ state }) => peerSeen(connected, state)),
    // A new file, or an old one that is wanted now.
    app.on.message(noticed),
    app.on.updated(noticed),
  ]).then(async () => {
    const peer = await app.api.getPeerStatus();
    connected = peer.connected;
    peerSeen(connected, peer.state);
  });
}

function noticed(message: Message) {
  if (message.direction === "out") {
    if (message.fileState === FILE_STATE.ARRIVED) show(message.id, null);
  } else if (!message.fileHere && parseMessageContent(message.content).file) {
    wake();
  }
}

// ---- What a person can do with a file ------------------------------------------------------

/** Pause a file, or let it move (again). */
export async function setMoving(message: Message, moving: boolean) {
  if (!moving) stopping.add(message.id);
  show(message.id, null);
  await app.api.setFileStep(message.id, moving ? "go" : "hold");
  if (moving && message.direction === "out") void signal({ kind: "ready", run });
}
