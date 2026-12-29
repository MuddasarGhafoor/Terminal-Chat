// What files and locations look like in words, the same on every device.

import { parseMessageContent, replyPreview, type FileInfo } from "./messageText";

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

// ---- Both in one line ----------------------------------------------------------

/** What a message says in one short line, for quotes, pins and the like. */
export function messagePreview(content: string, max = 90): string {
  const { body, file } = parseMessageContent(content);
  const location = parseLocation(body);
  if (location) return `[location] ${location.place}`;
  if (!file) return replyPreview(body, max);
  // A name can contain the marks that format a text.
  const line = `[${fileKind(body)}] ${body}`;
  return line.length <= max ? line : `${line.slice(0, max)}…`;
}
