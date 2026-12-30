// Helpers for rendering message bodies: emoji-only detection (for WhatsApp-
// style enlarged bubbles), URL tokenization (for safe clickable links), and a
// lightweight reply reference embedded inside the message content.

// ---------------------------------------------------------------------------
// Reply reference
//
// A reply stores only the id of the message it answers - never a copy of the
// original text. To avoid any change to the backend, database, relay protocol
// or message lifecycle, that id travels inside the existing (encrypted) message
// content as a compact header:
//
//     <RS> replyToId <US> actual body text
//
// The delimiters are the C0 control characters RECORD SEPARATOR (U+001E) and
// UNIT SEPARATOR (U+001F). They never occur in typed text and are not stripped
// by JavaScript `trim()` or Rust `str::trim`, so the header survives the send
// path untouched. The UI parses it back out for display; the stored/transported
// bytes are otherwise identical to a normal message. Built with fromCharCode so
// the source file contains no invisible characters.
const REPLY_START = String.fromCharCode(0x1e);
const REPLY_SEP = String.fromCharCode(0x1f);

export interface ParsedContent {
  /** Id of the message this one replies to, or null for a normal message. */
  replyToId: string | null;
  /** The human-visible message text (header stripped); of a file, its name. */
  body: string;
  /** Set when the message announces a file. */
  file: FileInfo | null;
}

// A message that announces a file has a header too. The file itself never goes
// through the relay (see transfers.ts):
//
//     <FS> {"key":...,"size":...} <US> name of the file
//
// FILE SEPARATOR is U+001C. The desktop backend has the same format in
// desktop/src-tauri/src/control.rs. The key in it is only used there.
const FILE_START = String.fromCharCode(0x1c);

export interface FileInfo {
  /** In bytes. */
  size: number;
  /** Of a picture or a video, when the sender could tell. */
  width?: number;
  height?: number;
  /** Set for a voice message: how many seconds it is long. */
  voice?: number;
}

function parseFile(content: string): { file: FileInfo; name: string } | null {
  if (!content.startsWith(FILE_START)) return null;
  const sep = content.indexOf(REPLY_SEP);
  try {
    const { size, width, height, voice } = JSON.parse(content.slice(1, sep)) as FileInfo;
    if (typeof size !== "number") return null;
    return { file: { size, width, height, voice }, name: content.slice(sep + 1) };
  } catch {
    return null;
  }
}

/** Wrap a body with a reply header pointing at the original message id. */
export function encodeReply(replyToId: string, body: string): string {
  return `${REPLY_START}${replyToId}${REPLY_SEP}${body}`;
}

/** Announce a file. The apps put the key into the header as well. */
export function encodeFile(replyToId: string | null, header: FileInfo, name: string): string {
  const body = `${FILE_START}${JSON.stringify(header)}${REPLY_SEP}${name}`;
  return replyToId ? encodeReply(replyToId, body) : body;
}

/** Split stored content into its reply reference (if any) and visible body. */
export function parseMessageContent(content: string): ParsedContent {
  let replyToId: string | null = null;
  let body = content;
  if (content.startsWith(REPLY_START)) {
    const sep = content.indexOf(REPLY_SEP);
    if (sep > 1) {
      replyToId = content.slice(1, sep);
      body = content.slice(sep + 1);
    }
  }
  const announced = parseFile(body);
  return announced ? { replyToId, body: announced.name, file: announced.file } : { replyToId, body, file: null };
}

// ---------------------------------------------------------------------------
// Changes to a message
//
// They travel as normal encrypted messages whose content is an instruction, so
// the relay needs no change and cannot tell them apart from text:
//
//     <GS> E <US> targetId <US> new content     (edit)
//     <GS> D <US> targetId                      (delete for everyone)
//     <GS> R <US> targetId <US> emoji           (react; no emoji takes it back)
//     <GS> P <US> targetId <US> 1 or 0          (pin or unpin)
//     <GS> F <US> targetId <US> 1 or 0          (a file has arrived, or is not wanted)
//
// GROUP SEPARATOR (U+001D) never starts a typed message. The desktop backend
// has the same format in desktop/src-tauri/src/control.rs.
const CONTROL_START = String.fromCharCode(0x1d);

export type MessageChange =
  /** `content` may carry a reply header. */
  | { kind: "edit"; targetId: string; content: string }
  | { kind: "delete"; targetId: string }
  | { kind: "react"; targetId: string; emoji: string }
  | { kind: "pin"; targetId: string; pinned: boolean };

const encodeChange = (...parts: string[]) => CONTROL_START + parts.join(REPLY_SEP);

export function encodeEdit(targetId: string, content: string): string {
  return encodeChange("E", targetId, content);
}

export function encodeDelete(targetId: string): string {
  return encodeChange("D", targetId);
}

export function encodeReaction(targetId: string, emoji: string): string {
  return encodeChange("R", targetId, emoji);
}

export function encodePin(targetId: string, pinned: boolean): string {
  return encodeChange("P", targetId, pinned ? "1" : "0");
}

/** Anything short without spaces, since the set of emoji keeps growing. */
export function isReaction(emoji: string): boolean {
  return emoji.length <= 32 && !/[\s\u0000-\u001f\u007f-\u009f]/.test(emoji);
}

/** True for any instruction, including kinds this version does not know. */
export function isControl(content: string): boolean {
  return content.startsWith(CONTROL_START);
}

/** Read a change, or null when the content is something else. */
export function parseChange(content: string): MessageChange | null {
  if (!isControl(content)) return null;
  const [kind, targetId, ...rest] = content.slice(1).split(REPLY_SEP);
  if (!targetId) return null;
  const value = rest.length ? rest.join(REPLY_SEP) : null;
  if (kind === "D" && value === null) return { kind: "delete", targetId };
  if (value === null) return null;
  if (kind === "E" && !isControl(value)) return { kind: "edit", targetId, content: value };
  if (kind === "R" && isReaction(value)) return { kind: "react", targetId, emoji: value };
  if (kind === "P" && (value === "1" || value === "0")) {
    return { kind: "pin", targetId, pinned: value === "1" };
  }
  return null;
}

/** A short, single-line preview of a message body, without formatting marks. */
export function replyPreview(body: string, max = 90): string {
  const text = parseFormatting(body)
    .map((span) => span.text)
    .join("");
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= max) return collapsed;
  return collapsed.slice(0, max).trimEnd() + "…";
}

/** A message split into plain-text and link runs, in order. */
export interface TextToken {
  type: "text" | "link";
  value: string;
  href?: string;
}

// Matches an http(s) URL or a bare www. host. Kept deliberately simple; the
// trailing punctuation trim below handles URLs that end a sentence.
const URL_RE = /(?:https?:\/\/|www\.)[^\s]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)\]}'"]+$/;

/**
 * Split text into ordered text/link tokens. Only http(s)/www targets become
 * links, and hrefs are always normalized to an absolute https(s) URL so the
 * rendered anchor cannot be tricked into a relative or javascript: target.
 */
export function tokenizeLinks(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  let lastIndex = 0;
  URL_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = URL_RE.exec(text)) !== null) {
    let raw = match[0];
    const trailing = raw.match(TRAILING_PUNCT_RE);
    if (trailing) raw = raw.slice(0, raw.length - trailing[0].length);
    if (!raw) {
      URL_RE.lastIndex = match.index + match[0].length;
      continue;
    }

    const start = match.index;
    const end = start + raw.length;
    if (start > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, start) });
    }
    const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    tokens.push({ type: "link", value: raw, href });
    lastIndex = end;
    URL_RE.lastIndex = end;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Formatting
//
//     *bold*   _italic_   `code`   ```code block```
//
// The line that opens a code block can name the language: ```js
//
// The marks are part of the text, so an older app simply shows them. They only
// count around words: "2 * 3 * 4" and "snake_case_name" stay as they are.

export interface TextSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  /** Code on lines of its own. */
  block?: boolean;
  /** The language named above a code block. */
  lang?: string;
  /** Address of a link. */
  href?: string;
}

interface Style {
  bold?: boolean;
  italic?: boolean;
}

const MARKS: Record<string, keyof Style> = { "*": "bold", _: "italic" };
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const canPrecedeMark = (c: string | undefined) => c === undefined || /[\s([{"'~-]/.test(c);
const canFollowMark = (c: string | undefined) => c === undefined || /[\s)\]}"'~.,;:!?-]/.test(c);

/** Where the mark opened at `start` is closed, or -1. */
function closingMark(text: string, start: number, mark: string): number {
  for (let i = start + mark.length; i < text.length && text[i] !== "\n"; i++) {
    if (
      text.startsWith(mark, i) &&
      i > start + mark.length &&
      !isSpace(text[i - 1]) &&
      canFollowMark(text[i + mark.length])
    ) {
      return i;
    }
  }
  return -1;
}

function addText(text: string, style: Style, out: TextSpan[]): void {
  for (const token of tokenizeLinks(text)) {
    out.push(token.href ? { ...style, text: token.value, href: token.href } : { ...style, text: token.value });
  }
}

function addStyled(text: string, style: Style, out: TextSpan[]): void {
  let plainFrom = 0;
  for (let i = 0; i < text.length; i++) {
    const name = MARKS[text[i]];
    if (!name || style[name] || !canPrecedeMark(text[i - 1])) continue;
    // Many people write **bold** out of habit.
    const mark = text.startsWith("**", i) ? "**" : text[i];
    const inside = text[i + mark.length];
    if (isSpace(inside) || inside === text[i]) continue;
    const end = closingMark(text, i, mark);
    if (end === -1) continue;
    addText(text.slice(plainFrom, i), style, out);
    addStyled(text.slice(i + mark.length, end), { ...style, [name]: true }, out);
    i = end + mark.length - 1;
    plainFrom = i + 1;
  }
  addText(text.slice(plainFrom), style, out);
}

const FENCE = "```";
const CODE_RE = /```([\s\S]+?)```|`([^`\n]+)`/g;
const LANGUAGE_RE = /^([\w+#.-]{1,20})[ \t]*\n(?=[\s\S]*\S)/;

/** A code block was opened in this text and not closed. */
export const endsInCodeBlock = (text: string) => text.split(FENCE).length % 2 === 0;

/** Close a code block that was left open. */
export const closeCodeBlock = (text: string) => (endsInCodeBlock(text) ? `${text}\n${FENCE}` : text);

/** Split a message body into runs of text that look the same. */
export function parseFormatting(body: string): TextSpan[] {
  const out: TextSpan[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  CODE_RE.lastIndex = 0;
  while ((match = CODE_RE.exec(body)) !== null) {
    const block = match[1] as string | undefined;
    if (block !== undefined && !block.trim()) continue;
    const start = match.index;
    // A block stands on its own lines, so the line breaks around it are not
    // needed on top of that.
    const before = body.slice(last, start);
    addStyled(block === undefined ? before : before.replace(/\n$/, ""), {}, out);
    last = start + match[0].length;
    if (block === undefined) {
      out.push({ text: match[2], code: true });
    } else {
      const lang = LANGUAGE_RE.exec(block);
      // Without empty lines around it, but with the indentation of the first line.
      const code = block.slice(lang ? lang[0].length : 0).replace(/^(?:[ \t]*\n)+|\s+$/g, "");
      out.push({ text: code, code: true, block: true, ...(lang && { lang: lang[1] }) });
      if (body[last] === "\n") last++;
    }
  }
  addStyled(body.slice(last), {}, out);
  return out;
}

// Emoji detection must run on both Chromium (desktop webview) and Hermes
// (mobile). Hermes in RN 0.74 does NOT support Unicode property escapes
// (\p{...}); even a *literal* like /\p{Extended_Pictographic}/u throws
// "Invalid RegExp: Invalid escape" when this module is evaluated, which would
// wipe out every export of this file. So the property-escape regexes are built
// lazily via `new RegExp` (a catchable runtime error) and fall back to a broad
// surrogate-range matcher when the engine rejects them. Engines that support
// \p{} (the desktop) get exactly the same behavior as before.
function tryRegExp(pattern: string, flags: string): RegExp | null {
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

// Broad emoji code-point ranges for the Hermes fallback. No \p{} needed; \u{}
// code-point escapes work under the `u` flag, which Hermes does support. This is
// only used for emoji-only bubble sizing, so a slightly wide net is acceptable.
const EMOJI_FALLBACK_RANGES =
  "\\u{1F000}-\\u{1FAFF}\\u{2190}-\\u{21FF}\\u{2300}-\\u{27BF}" +
  "\\u{2B00}-\\u{2BFF}\\u{1F1E6}-\\u{1F1FF}\\uFE0F\\u20E3\\u200D";

const PICTOGRAPHIC_RE =
  tryRegExp("\\p{Extended_Pictographic}", "u") ??
  new RegExp("[" + EMOJI_FALLBACK_RANGES + "]", "u");

const PICTOGRAPHIC_GLOBAL_RE =
  tryRegExp("\\p{Extended_Pictographic}", "gu") ??
  new RegExp("[" + EMOJI_FALLBACK_RANGES + "]", "gu");

// Allowed code points for an "emoji only" message: pictographic emoji, skin-tone
// modifiers, regional indicators, the variation selector (U+FE0F), the combining
// enclosing keycap (U+20E3), ZWJ (U+200D) and whitespace.
const EMOJI_ONLY_RE =
  tryRegExp(
    "^(?:\\p{Extended_Pictographic}|\\p{Emoji_Modifier}|[\\u{1F1E6}-\\u{1F1FF}]|\\uFE0F|\\u20E3|\\u200D|\\s)+$",
    "u"
  ) ?? new RegExp("^(?:[" + EMOJI_FALLBACK_RANGES + "]|\\s)+$", "u");

export interface EmojiInfo {
  /** The whole message is emoji (plus optional whitespace). */
  emojiOnly: boolean;
  /** Number of visible emoji graphemes (used to scale the bubble). */
  count: number;
}

function countEmojiGraphemes(text: string): number {
  const compact = text.replace(/\s/g, "");
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const seg = new (Intl as unknown as { Segmenter: typeof Intl.Segmenter }).Segmenter(undefined, {
      granularity: "grapheme",
    });
    return Array.from(seg.segment(compact)).length;
  }
  PICTOGRAPHIC_GLOBAL_RE.lastIndex = 0;
  const matches = compact.match(PICTOGRAPHIC_GLOBAL_RE);
  return matches ? matches.length : 1;
}

/** Detect emoji-only messages and how many emoji they contain. */
export function analyzeEmoji(text: string): EmojiInfo {
  const trimmed = text.trim();
  if (!trimmed || !PICTOGRAPHIC_RE.test(trimmed) || !EMOJI_ONLY_RE.test(trimmed)) {
    return { emojiOnly: false, count: 0 };
  }
  return { emojiOnly: true, count: countEmojiGraphemes(trimmed) };
}

/** Bubble size modifier class for an emoji-only message, or "" otherwise. */
export function emojiSizeClass(info: EmojiInfo): string {
  if (!info.emojiOnly) return "";
  if (info.count <= 1) return "bubble--emoji bubble--emoji-1";
  if (info.count === 2) return "bubble--emoji bubble--emoji-2";
  if (info.count === 3) return "bubble--emoji bubble--emoji-3";
  if (info.count <= 6) return "bubble--emoji bubble--emoji-many";
  return "";
}
