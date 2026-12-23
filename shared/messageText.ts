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
  /** The human-visible message text (header stripped). */
  body: string;
}

/** Wrap a body with a reply header pointing at the original message id. */
export function encodeReply(replyToId: string, body: string): string {
  return `${REPLY_START}${replyToId}${REPLY_SEP}${body}`;
}

/** Split stored content into its reply reference (if any) and visible body. */
export function parseMessageContent(content: string): ParsedContent {
  if (content.startsWith(REPLY_START)) {
    const sep = content.indexOf(REPLY_SEP);
    if (sep > 1) {
      return { replyToId: content.slice(1, sep), body: content.slice(sep + 1) };
    }
  }
  return { replyToId: null, body: content };
}

// ---------------------------------------------------------------------------
// Edits and deletions
//
// They travel as normal encrypted messages whose content is an instruction, so
// the relay needs no change and cannot tell them apart from text:
//
//     <GS> E <US> targetId <US> new content     (edit)
//     <GS> D <US> targetId                      (delete)
//
// GROUP SEPARATOR (U+001D) never starts a typed message. The desktop backend
// has the same format in desktop/src-tauri/src/control.rs.
const CONTROL_START = String.fromCharCode(0x1d);

export interface MessageChange {
  targetId: string;
  /** The new content (it may carry a reply header), or null for a deletion. */
  content: string | null;
}

export function encodeEdit(targetId: string, content: string): string {
  return `${CONTROL_START}E${REPLY_SEP}${targetId}${REPLY_SEP}${content}`;
}

export function encodeDelete(targetId: string): string {
  return `${CONTROL_START}D${REPLY_SEP}${targetId}`;
}

/** True for any instruction, including kinds this version does not know. */
export function isControl(content: string): boolean {
  return content.startsWith(CONTROL_START);
}

/** Read an edit or deletion, or null when the content is something else. */
export function parseChange(content: string): MessageChange | null {
  if (!isControl(content)) return null;
  const kind = content.slice(1, 3);
  const rest = content.slice(3);
  if (kind === `D${REPLY_SEP}`) return rest ? { targetId: rest, content: null } : null;
  if (kind !== `E${REPLY_SEP}`) return null;
  const sep = rest.indexOf(REPLY_SEP);
  return sep > 0 ? { targetId: rest.slice(0, sep), content: rest.slice(sep + 1) } : null;
}

/** A short, single-line preview of a message body for reply quotes. */
export function replyPreview(body: string, max = 90): string {
  const collapsed = body.replace(/\s+/g, " ").trim();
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
