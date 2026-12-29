// Words that are the same on every device: what the start screen prints and
// understands, the commands inside the chat, and what a line of the terminal view
// starts with.

import { THEMES, type Clock, type LineStyle, type Theme } from "./types";

const two = (n: number) => String(n).padStart(2, "0");

/** The time of day: "6:06 AM" or "06:06". */
export function clockTime(ms: number, clock: Clock): string {
  const d = new Date(ms);
  const minutes = two(d.getMinutes());
  if (clock === "24") return `${two(d.getHours())}:${minutes}`;
  return `${d.getHours() % 12 || 12}:${minutes} ${d.getHours() < 12 ? "AM" : "PM"}`;
}

// ---- Start screen ----------------------------------------------------------

export type StartCommand = "chat" | "settings" | "help" | "version" | "clear" | "exit" | "setup";

const START_WORDS: Record<string, StartCommand> = {
  chat: "chat",
  login: "chat",
  open: "chat",
  settings: "settings",
  help: "help",
  commands: "help",
  "?": "help",
  version: "version",
  ver: "version",
  clear: "clear",
  cls: "clear",
  exit: "exit",
  quit: "exit",
  setup: "setup",
};

const START_HELP: ReadonlyArray<[string, string]> = [
  ["chat", "open the chat"],
  ["settings", "open the settings"],
  ["help", "show this list"],
  ["version", "show the version"],
  ["clear", "clear the screen"],
  ["exit", "close the app"],
];

const table = (rows: ReadonlyArray<[string, string]>, width: number) =>
  rows.map(([use, text]) => `  ${use.padEnd(width)}${text}`);

export const versionLine = (version: string) => `TerminalChat [Version ${version}]`;

/** The first lines, like the ones a console shows when it opens. */
export const startLines = (version: string, needsSetup = false): string[] => [
  versionLine(version),
  "A private chat for two people. End-to-end encrypted.",
  "",
  needsSetup
    ? 'There is no account yet. To make one, enter "setup".'
    : 'To open the app, enter "chat". For help, enter "help". For settings, enter "settings".',
  "",
];

export const startPrompt = (username: string | null) => `C:\\Users\\${username ?? "Guest"}>`;
export const passwordPrompt = (username: string | null) => `Password for ${username ?? "user"}: `;

/** null = nothing was typed. */
export function parseStart(line: string): StartCommand | { unknown: string } | null {
  const word = line.trim().split(/\s+/)[0];
  if (!word) return null;
  const known = Object.prototype.hasOwnProperty.call(START_WORDS, word.toLowerCase());
  return known ? START_WORDS[word.toLowerCase()] : { unknown: word };
}

export const startHelp = () => table(START_HELP, 12);

export const unknownStart = (word: string) => [
  `'${word}' is not recognized as a command.`,
  'Enter "help" to see all commands.',
];

export const waitText = (seconds: number) =>
  `Too many attempts. Try again in ${Math.floor(seconds / 60)}:${two(seconds % 60)}.`;

/** Shown above the typing line while the relay has no room for more messages. */
export const waitingText = (count: number) =>
  `The relay is full. ${count === 1 ? "1 message is" : `${count} messages are`} waiting and will be sent automatically.`;

/** Finish the word when only one command starts like it. */
export function completeStart(line: string): string {
  return completeFrom(START_HELP.map(([use]) => use), line);
}

function completeFrom(words: string[], line: string): string {
  const found = line ? words.filter((word) => word.startsWith(line.toLowerCase())) : [];
  return found.length === 1 ? found[0] : line;
}

// ---- Inside the chat -------------------------------------------------------

export type ChatCommand =
  | { name: "search"; query: string }
  | { name: "view"; theme: Theme | null }
  | { name: "alerts"; on: boolean | null }
  /** These are about the last message: your own, or the one of the other person. */
  | { name: "react"; emoji: string }
  | { name: "reply" | "edit" | "delete" | "pin" | "star" | "copy" }
  | { name: "starred" }
  | { name: "emoji" }
  | { name: "file" }
  | { name: "location" }
  | { name: "settings" }
  | { name: "lock" }
  | { name: "help" }
  | { name: "clear" };

const CHAT_HELP: ReadonlyArray<[string, string]> = [
  ["/reply", "answer the last message"],
  ["/react EMOJI", "react to the last message"],
  ["/edit", "change your last message"],
  ["/delete", "delete your last message"],
  ["/copy", "copy the last message"],
  ["/pin", "pin or unpin the last message"],
  ["/star", "star or unstar the last message"],
  ["/search TEXT", "find messages"],
  ["/starred", "show the starred messages"],
  ["/emoji", "pick an emoji"],
  ["/file", "send files, pictures or videos"],
  ["/location", "send where you are"],
  ["/alerts on|off", "notifications"],
  ["/view NAME", THEMES.join(", ")],
  ["/settings", "open the settings"],
  ["/clear", "hide this help"],
  ["/lock", "lock the chat"],
];

/** What the phone cannot do (yet). */
const DESKTOP_ONLY = ["/copy", "/file", "/location"];

export const chatHelp = (touch: boolean) => [
  ...table(touch ? CHAT_HELP.filter(([use]) => !DESKTOP_ONLY.includes(use)) : CHAT_HELP, 17),
  "",
  touch ? "Hold any message to do these things with it." : "Right-click any message to do these things with it.",
  "Write *bold*, _italic_ and `code`. Links work by themselves.",
  "To send a text that starts with a command, type // first.",
];

/** What was typed on the last line: a command, or text to send. */
export function parseChat(line: string): { command: ChatCommand } | { error: string } | { text: string } {
  if (line.startsWith("//")) return { text: line.slice(1) };
  const match = /^\/([a-z?]+)(?:\s+([\s\S]*))?$/i.exec(line);
  // Text like "/home/files" is no command.
  if (!match) return { text: line };
  const word = match[1].toLowerCase();
  const rest = (match[2] ?? "").trim();
  switch (word) {
    case "search":
    case "find":
      return { command: { name: "search", query: rest } };
    case "view": {
      const theme = THEMES.find((name) => name === rest.toLowerCase());
      if (rest && !theme) return { error: `Unknown view. Choose one: ${THEMES.join(", ")}.` };
      return { command: { name: "view", theme: theme ?? null } };
    }
    case "alerts": {
      const value = rest.toLowerCase();
      if (value && value !== "on" && value !== "off") return { error: "Use /alerts on or /alerts off." };
      return { command: { name: "alerts", on: value ? value === "on" : null } };
    }
    case "react":
      return { command: { name: "react", emoji: rest } };
    case "reply":
    case "edit":
    case "delete":
    case "pin":
    case "star":
    case "copy":
      if (rest) break;
      return { command: { name: word } };
    case "starred":
    case "emoji":
    case "file":
    case "location":
    case "settings":
    case "lock":
    case "help":
    case "clear":
      if (rest) break;
      return { command: { name: word } };
    case "?":
      return { command: { name: "help" } };
  }
  return { error: `Unknown command: ${line.trim()}. Enter /help for all commands, or type // to send it as text.` };
}

export function completeChat(line: string): string {
  return completeFrom(CHAT_HELP.map(([use]) => use.split(" ")[0]), line);
}

/** What a message starts with in the terminal view. All of one name are equally long. */
export function linePrefix(style: LineStyle, name: string, timestamp: number, clock: Clock = "24"): string {
  const d = new Date(timestamp);
  const [hours, half] =
    clock === "24" ? [d.getHours(), ""] : [d.getHours() % 12 || 12, d.getHours() < 12 ? " AM" : " PM"];
  const time = `${two(hours)}:${two(d.getMinutes())}`;
  switch (style) {
    case "full":
      return `${two(d.getMonth() + 1)}/${two(d.getDate())}/${d.getFullYear()}|${time}:${two(d.getSeconds())}${half}\\${name}\\`;
    case "path":
      return `Users\\${name}\\`;
    case "short":
      return `${time}${half} ${name}> `;
  }
}

/** What the line that is being typed starts with. */
export const inputPrompt = (style: LineStyle, name: string) =>
  style === "short" ? `${name}> ` : `Users\\${name}\\`;
