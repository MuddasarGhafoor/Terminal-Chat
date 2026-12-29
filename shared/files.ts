// What files and locations look like in words, the same on every device.

import { clockTime } from "./console";
import { parseMessageContent, replyPreview, type FileInfo } from "./messageText";
import { FILE_STATE, type Clock, type Message } from "./types";

/** Files can be up to this big. */
export const MAX_FILE_BYTES = 2 * 1024 ** 3;
/** Bigger files wait until the other person asks for them. */
export const ASK_ABOVE_BYTES = 20 * 1024 ** 2;

export type FileKind = "picture" | "video" | "audio" | "file";

const KINDS: Record<Exclude<FileKind, "file">, readonly string[]> = {
  picture: ["jpg", "jpeg", "jfif", "png", "gif", "webp", "avif", "bmp"],
  video: ["mp4", "m4v", "webm", "mov"],
  audio: ["mp3", "m4a", "wav", "ogg", "oga", "opus", "flac", "aac"],
};

/** The letters after the last dot, in lower case; "" without any. */
export const fileEnding = (name: string) => /\.([^.\s]{1,10})$/.exec(name)?.[1].toLowerCase() ?? "";

/** What can be done with a file: shown, played, or only opened in a program. */
export function fileKind(name: string): FileKind {
  const ending = fileEnding(name);
  return (Object.keys(KINDS) as (keyof typeof KINDS)[]).find((kind) => KINDS[kind].includes(ending)) ?? "file";
}

export const KIND_NAMES: Record<FileKind, string> = {
  picture: "Pictures",
  video: "Videos",
  audio: "Voice messages and sound",
  file: "Other files",
};

/** A length of time: "0:07", "12:30" or "1:02:03". */
export function lengthText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const minutes = Math.floor(s / 60);
  return minutes < 60 ? `${minutes}:${two(s % 60)}` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(s % 60)}`;
}

/** "240 KB", "3.1 MB" or "1.2 GB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  // Before rounding would show "1024 KB".
  while (value >= 1023.5 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit > 0 && value < 9.95 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

// ---- All files of the chat -------------------------------------------------------

export interface FileEntry {
  message: Message;
  name: string;
  /** What to show in place of the name. */
  label?: string;
  size: number;
  kind: FileKind;
}

export function filesOf(messages: readonly Message[]): FileEntry[] {
  return messages.flatMap((message) => {
    const { body, file } = parseMessageContent(message.content);
    if (!file || message.deleted) return [];
    const voice = file.voice !== undefined;
    return {
      message,
      name: body,
      label: voice ? `Voice message, ${lengthText(file.voice!)}` : undefined,
      size: file.size,
      kind: voice ? "audio" : fileKind(body),
    };
  });
}

/** How many files are on this device, and how big they are together. */
export function spaceUsed(files: readonly FileEntry[]): Record<FileKind | "all", { count: number; size: number }> {
  const none = () => ({ count: 0, size: 0 });
  const used = { picture: none(), video: none(), audio: none(), file: none(), all: none() };
  for (const { message, size, kind } of files) {
    if (!message.fileHere) continue;
    for (const sum of [used[kind], used.all]) {
      sum.count++;
      sum.size += size;
    }
  }
  return used;
}

/** Files on this device that nobody waits for. */
export const removable = ({ message }: FileEntry) =>
  Boolean(message.fileHere) &&
  (message.direction === "in" || message.fileState === FILE_STATE.ARRIVED || message.fileState === FILE_STATE.GONE);

/** How old files are that get cleaned up, in days. */
export const AGES: ReadonlyArray<[number, string]> = [
  [0, "Of any age"],
  [30, "Older than 30 days"],
  [90, "Older than 90 days"],
  [365, "Older than a year"],
];

/** How much of a file has moved: "62% of 84 MB". */
export const progressText = (part: number, file: FileInfo) =>
  `${Math.min(100, Math.floor(part * 100))}% of ${sizeText(file.size)}`;

// ---- Locations ---------------------------------------------------------------
//
// A location is a normal text with a link to a map, so every version of the app
// shows something useful.

const LOCATION_RE = /^My location: (https:\/\/www\.google\.com\/maps\?q=(-?\d+\.\d+),(-?\d+\.\d+))$/;

/** Five decimals are about one metre. */
export const locationText = (latitude: number, longitude: number) =>
  `My location: https://www.google.com/maps?q=${latitude.toFixed(5)},${longitude.toFixed(5)}`;

export function parseLocation(body: string): { url: string; place: string } | null {
  const match = LOCATION_RE.exec(body);
  return match && { url: match[1], place: `${match[2]}, ${match[3]}` };
}

// ---- Live location -------------------------------------------------------------
//
// The message only says that somebody shares where they are, and for how long. The
// positions go directly from phone to phone, and are kept nowhere. Whoever stops
// earlier edits the message.

/** How long a live location can be shared, in minutes. */
export const LIVE_MINUTES: readonly number[] = [15, 60, 480];

const LIVE_RE = /^Live location for (\d{1,3}) minutes$/;
const LIVE_ENDED = "Live location, ended";

export const liveLocationText = (minutes: number) => `Live location for ${minutes} minutes`;
export const LIVE_ENDED_TEXT = LIVE_ENDED;

/** Until when a message shares a live location; 0 once it was ended, null for any other. */
export function liveUntil({ content, timestamp }: Pick<Message, "content" | "timestamp">): number | null {
  if (content === LIVE_ENDED) return 0;
  const match = LIVE_RE.exec(content);
  return match && timestamp + Number(match[1]) * 60_000;
}

/** "until 18:45" or "ended". */
export const liveText = (until: number, clock: Clock, now = Date.now()) =>
  until > now ? `until ${clockTime(until, clock)}` : "ended";

// ---- All of them in one line ----------------------------------------------------

/** What a message says in one short line, for quotes, pins and the like. */
export function messagePreview(content: string, max = 90): string {
  const { body, file } = parseMessageContent(content);
  if (liveUntil({ content: body, timestamp: 0 }) !== null) return "[live location]";
  const location = parseLocation(body);
  if (location) return `[location] ${location.place}`;
  if (file?.voice !== undefined) return `[voice] ${lengthText(file.voice)}`;
  if (!file) return replyPreview(body, max);
  // A name can contain the marks that format a text.
  const line = `[${fileKind(body)}] ${body}`;
  return line.length <= max ? line : `${line.slice(0, max)}…`;
}
