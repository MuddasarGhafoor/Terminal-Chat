// Scrollable message area with WhatsApp-style day separators, sent/received
// bubble alignment, per-bubble time + tick line, optional search highlighting,
// and WhatsApp-style replies (a quoted preview of the referenced message plus a
// hover Reply action). Auto-scrolls to the bottom on new content unless the
// user has scrolled up to read history.

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Reply } from "lucide-react";
import type { Message } from "../types";
import { formatDateSeparator, formatTime, isDifferentDay } from "../lib/format";
import {
  analyzeEmoji,
  emojiSizeClass,
  parseMessageContent,
  replyPreview,
  tokenizeLinks,
} from "@shared/messageText";
import { MessageTicks } from "./MessageTicks";

interface MessageListProps {
  messages: Message[];
  searchQuery: string;
  peerName: string;
  /** Start a reply to the given message. */
  onReply: (msg: Message) => void;
  /** Jump to (and briefly flash) a referenced message. */
  onJumpToMessage: (id: string) => void;
  /** Id of the message to flash after a jump, or null. */
  flashId: string | null;
}

/** Split a message body into highlighted / plain segments for search. */
function highlight(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let index = 0;
  let key = 0;
  for (;;) {
    const found = lower.indexOf(needle, index);
    if (found === -1) {
      parts.push(text.slice(index));
      break;
    }
    if (found > index) parts.push(text.slice(index, found));
    parts.push(
      <mark key={key++} className="bubble__hl">
        {text.slice(found, found + needle.length)}
      </mark>
    );
    index = found + needle.length;
  }
  return parts;
}

/**
 * Render a message body: URLs become safe external links; the remaining text
 * keeps search highlighting. Emoji-only bodies skip link parsing entirely.
 */
function renderBody(body: string, query: string, emojiOnly: boolean): React.ReactNode {
  if (emojiOnly) return body;
  const tokens = tokenizeLinks(body);
  return tokens.map((tok, i) =>
    tok.type === "link" ? (
      <a
        key={i}
        className="bubble__link"
        href={tok.href}
        target="_blank"
        rel="noopener noreferrer nofollow"
      >
        {highlight(tok.value, query)}
      </a>
    ) : (
      <Fragment key={i}>{highlight(tok.value, query)}</Fragment>
    )
  );
}

export function MessageList({
  messages,
  searchQuery,
  peerName,
  onReply,
  onJumpToMessage,
  flashId,
}: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  // Live map of message id -> row element, for jump-to-original scrolling.
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Parse every message once: strip the reply header into { replyToId, body }.
  const parsed = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parseMessageContent>>();
    for (const m of messages) map.set(m.id, parseMessageContent(m.content));
    return map;
  }, [messages]);

  // Track whether the user is pinned to the bottom.
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottom.current = distance < 80;
  };

  // Auto-scroll to bottom when appropriate (and always on first render).
  useLayoutEffect(() => {
    if (stickToBottom.current) {
      bottomRef.current?.scrollIntoView({ block: "end" });
    }
  }, [messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, []);

  // Scroll the flashed (jumped-to) message into view.
  useEffect(() => {
    if (!flashId) return;
    rowRefs.current.get(flashId)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [flashId]);

  const needle = searchQuery.trim().toLowerCase();
  const filtered = needle
    ? messages.filter((m) => (parsed.get(m.id)?.body ?? m.content).toLowerCase().includes(needle))
    : messages;

  return (
    <div className="messages" ref={scrollRef} onScroll={onScroll}>
      <div className="messages__inner">
        {filtered.length === 0 && (
          <div className="messages__empty">
            {searchQuery.trim()
              ? "No messages match your search."
              : "No messages yet. Say hello — end to end encrypted."}
          </div>
        )}

        {filtered.map((msg, i) => {
          const prev = filtered[i - 1];
          const showSeparator = !prev || isDifferentDay(prev.timestamp, msg.timestamp);
          const { replyToId, body } = parsed.get(msg.id) ?? { replyToId: null, body: msg.content };
          const emoji = analyzeEmoji(body);
          const emojiClass = emojiSizeClass(emoji);

          // Resolve the quoted original (if this message is a reply).
          let quote: { name: string; text: string; available: boolean } | null = null;
          if (replyToId) {
            const original = messages.find((m) => m.id === replyToId);
            if (original) {
              const origBody = parsed.get(original.id)?.body ?? original.content;
              quote = {
                name: original.direction === "out" ? "You" : peerName,
                text: replyPreview(origBody),
                available: true,
              };
            } else {
              quote = { name: "", text: "Original message unavailable", available: false };
            }
          }

          const bubble = (
            <div className={`bubble bubble--${msg.direction} ${emojiClass} ${msg.id === flashId ? "is-flash" : ""}`}>
              {quote && (
                <button
                  type="button"
                  className="bubble__quote"
                  onClick={() => quote?.available && onJumpToMessage(replyToId!)}
                  disabled={!quote.available}
                >
                  {quote.name && <span className="bubble__quote-name">{quote.name}</span>}
                  <span className="bubble__quote-text">{quote.text}</span>
                </button>
              )}
              <div className="bubble__text">{renderBody(body, searchQuery, Boolean(emojiClass))}</div>
              <div className="bubble__meta">
                <span className="bubble__time">{formatTime(msg.timestamp)}</span>
                {msg.direction === "out" && <MessageTicks status={msg.status} />}
              </div>
            </div>
          );

          const replyBtn = (
            <button
              type="button"
              className="bubble__reply-btn"
              onClick={() => onReply(msg)}
              title="Reply"
              aria-label="Reply to message"
            >
              <Reply size={16} />
            </button>
          );

          return (
            <div key={msg.id}>
              {showSeparator && (
                <div className="day-separator">
                  <span>{formatDateSeparator(msg.timestamp)}</span>
                </div>
              )}
              <div
                className={`bubble-row bubble-row--${msg.direction}`}
                ref={(el) => {
                  if (el) rowRefs.current.set(msg.id, el);
                  else rowRefs.current.delete(msg.id);
                }}
              >
                {msg.direction === "out" ? (
                  <>
                    {replyBtn}
                    {bubble}
                  </>
                ) : (
                  <>
                    {bubble}
                    {replyBtn}
                  </>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
