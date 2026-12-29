// The chat as a text that anyone can read, with the names for the files that go along.
// Like the backups it is made on the device; unlike them it is not encrypted.

import { fileKind, lengthText, liveUntil, sizeText, type FileKind } from "./files";
import { parseMessageContent } from "./messageText";
import type { Message } from "./types";

/** What an export can contain. */
export type ExportPart = "text" | "picture" | "video" | "audio" | "file";
export const EXPORT_PARTS: ReadonlyArray<[ExportPart, string]> = [
  ["text", "Messages"],
  ["picture", "Pictures"],
  ["video", "Videos"],
  ["audio", "Voice messages and sound"],
  ["file", "Other files"],
];

export interface ExportChoice {
  parts: readonly ExportPart[];
  /** Only messages from this moment on, and before that one; null for no limit. */
  from: number | null;
  to: number | null;
}

export interface ChatExport {
  text: string;
  /** Files that go along, with a name of their own each. */
  files: { id: string; name: string }[];
  /** How many lines the text has a message in. */
  messages: number;
}

const two = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const time = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

/** Put the time in front, and make sure that no two names are the same. */
function fileName(name: string, at: Date, used: Set<string>): string {
  const base = `${day(at)} ${time(at).replace(":", ".")} ${name}`;
  const dot = base.lastIndexOf(".");
  const [stem, ending] = dot > 16 ? [base.slice(0, dot), base.slice(dot)] : [base, ""];
  let free = base;
  for (let i = 2; used.has(free.toLowerCase()); i++) free = `${stem} (${i})${ending}`;
  used.add(free.toLowerCase());
  return free;
}

/** From when messages are exported. */
export type ExportSpan = "all" | "week" | "month" | "year" | "dates";
export const EXPORT_SPANS: ReadonlyArray<[ExportSpan, string]> = [
  ["all", "The whole chat"],
  ["week", "The last 7 days"],
  ["month", "The last 30 days"],
  ["year", "The last 365 days"],
  ["dates", "Between two days"],
];
const SPAN_DAYS = { week: 7, month: 30, year: 365 };

/** The first and the last moment. The days are written like "2026-12-30", or empty. */
export function exportSpan(span: ExportSpan, first: string, last: string): Pick<ExportChoice, "from" | "to"> {
  if (span === "all") return { from: null, to: null };
  if (span !== "dates") return { from: Date.now() - SPAN_DAYS[span] * 86_400_000, to: null };
  const start = (text: string, add = 0) => {
    const [y, m, d] = text.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d + add).getTime() : null;
  };
  // The last day counts as a whole.
  return { from: start(first), to: start(last, 1) };
}

/** `messages` are in the order of the chat, and `original` finds a quoted one. */
export function exportChat(
  messages: readonly Message[],
  { parts, from, to }: ExportChoice,
  names: { me: string; peer: string },
  original: (id: string) => Message | null | undefined
): ChatExport {
  const used = new Set<string>();
  const files: ChatExport["files"] = [];
  const lines: string[] = [];
  let count = 0;
  let lastDay = "";
  const nameOf = (m: Message) => (m.direction === "out" ? names.me : names.peer);

  for (const m of messages) {
    if ((from !== null && m.timestamp < from) || (to !== null && m.timestamp >= to)) continue;
    const { body, file, replyToId } = parseMessageContent(m.content);
    const kind: FileKind = file?.voice !== undefined ? "audio" : fileKind(body);
    if (!parts.includes(file && !m.deleted ? kind : "text")) continue;
    const at = new Date(m.timestamp);
    if (day(at) !== lastDay) {
      lastDay = day(at);
      lines.push("", `---- ${lastDay} ----`);
    }
    const quoted = replyToId ? original(replyToId) : null;
    const answers = quoted ? `(to ${nameOf(quoted)}, ${time(new Date(quoted.timestamp))}) ` : "";
    let text = body;
    if (m.deleted) {
      text = "(deleted)";
    } else if (file) {
      const what = file.voice !== undefined ? `voice message, ${lengthText(file.voice)}` : sizeText(file.size);
      if (m.fileHere) {
        const name = fileName(body, at, used);
        files.push({ id: m.id, name });
        text = `<file: ${name}> (${what})`;
      } else {
        text = `<file: ${body}> (${what}, not on this device)`;
      }
    } else if (liveUntil(m) !== null) {
      text = "(live location)";
    }
    const reactions = [
      m.myReaction && `${names.me} ${m.myReaction}`,
      m.peerReaction && `${names.peer} ${m.peerReaction}`,
    ].filter(Boolean);
    const marks = [m.edited && !m.deleted && "edited", ...reactions].filter(Boolean);
    // Further lines of a message are moved in, so nobody can fake a line of the chat.
    lines.push(
      `${time(at)} ${nameOf(m)}: ${answers}${text.replace(/\r\n?|\n/g, "\n      ")}${marks.length ? ` [${marks.join(", ")}]` : ""}`
    );
    count++;
  }
  const head = [`Chat of ${names.me} and ${names.peer}`, `Exported ${day(new Date())} ${time(new Date())}`];
  return { text: [...head, ...lines, ""].join("\n").replace(/\n/g, "\r\n"), files, messages: count };
}
