// Code in colours, or a part of it.

import type { CodeToken } from "@shared/highlight";

interface CodeTextProps {
  tokens: readonly CodeToken[];
  /** Only the characters from here on, and before `to`. */
  from?: number;
  to?: number;
}

export function CodeText({ tokens, from = 0, to = Infinity }: CodeTextProps) {
  let at = 0;
  return tokens.map(({ text, kind }, i) => {
    const start = at;
    at += text.length;
    const part = text.slice(Math.max(0, from - start), Math.max(0, to - start));
    if (!part) return null;
    return kind === "plain" ? part : <span key={i} className={`code-${kind}`}>{part}</span>;
  });
}
