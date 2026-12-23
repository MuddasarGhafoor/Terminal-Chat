// One message: bubble, quoted original, time and ticks, and the buttons beside
// it. Memoized, so a new message or tick redraws one bubble and not the chat.

import { Fragment, memo } from "react";
import { ChevronDown, Reply } from "lucide-react";
import type { Message } from "../types";
import { formatTime } from "../lib/format";
import {
  analyzeEmoji,
  emojiSizeClass,
  parseMessageContent,
  replyPreview,
  tokenizeLinks,
} from "@shared/messageText";
import type { MenuPosition } from "./MessageMenu";
import { MessageTicks } from "./MessageTicks";

export interface BubbleActions {
  onReply: (msg: Message) => void;
  onMenu: (msg: Message, at: MenuPosition) => void;
  /** Show the quoted original in the chat. */
  onJumpToMessage: (id: string) => void;
  onOpenLink: (url: string) => void;
}

interface MessageBubbleProps extends BubbleActions {
  message: Message;
  /** The quoted message; undefined while it is looked up, null when gone. */
  original: Message | null | undefined;
  searchQuery: string;
  peerName: string;
  flash: boolean;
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
 * Render a message body: URLs open in the browser; the remaining text keeps
 * search highlighting. Emoji-only bodies skip link parsing entirely.
 */
function renderBody(
  body: string,
  query: string,
  emojiOnly: boolean,
  onOpenLink: (url: string) => void
): React.ReactNode {
  if (emojiOnly) return body;
  return tokenizeLinks(body).map((tok, i) => {
    if (tok.type === "text") return <Fragment key={i}>{highlight(tok.value, query)}</Fragment>;
    const open = (e: React.MouseEvent) => {
      e.preventDefault();
      if (e.button !== 2) onOpenLink(tok.href!);
    };
    return (
      <a key={i} className="bubble__link" href={tok.href} onClick={open} onAuxClick={open}>
        {highlight(tok.value, query)}
      </a>
    );
  });
}

function Quote({
  id,
  original,
  peerName,
  onJump,
}: {
  id: string;
  original: Message | null | undefined;
  peerName: string;
  onJump: (id: string) => void;
}) {
  const text =
    original === undefined
      ? "…"
      : original === null
        ? "Original message unavailable"
        : original.deleted
          ? "Message deleted"
          : replyPreview(parseMessageContent(original.content).body);
  return (
    <button type="button" className="bubble__quote" onClick={() => onJump(id)} disabled={!original}>
      {original && (
        <span className="bubble__quote-name">{original.direction === "out" ? "You" : peerName}</span>
      )}
      <span className="bubble__quote-text">{text}</span>
    </button>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  original,
  searchQuery,
  peerName,
  flash,
  onReply,
  onMenu,
  onJumpToMessage,
  onOpenLink,
}: MessageBubbleProps) {
  const { replyToId, body } = parseMessageContent(message.content);
  const emojiClass = message.deleted ? "" : emojiSizeClass(analyzeEmoji(body));

  const actions = (
    <div className="bubble__actions">
      {!message.deleted && (
        <button
          type="button"
          className="bubble__action"
          onClick={() => onReply(message)}
          title="Reply"
          aria-label="Reply to message"
        >
          <Reply size={16} />
        </button>
      )}
      <button
        type="button"
        className="bubble__action"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          onMenu(message, { x: box.left, y: box.bottom + 2 });
        }}
        title="More"
        aria-label="More actions"
        aria-haspopup="menu"
      >
        <ChevronDown size={16} />
      </button>
    </div>
  );

  return (
    <div className={`bubble-row bubble-row--${message.direction}`} data-message-id={message.id}>
      {message.direction === "out" && actions}
      <div
        className={`bubble bubble--${message.direction} ${emojiClass} ${flash ? "is-flash" : ""}`}
        onContextMenu={(e) => onMenu(message, { x: e.clientX, y: e.clientY })}
      >
        {replyToId && (
          <Quote id={replyToId} original={original} peerName={peerName} onJump={onJumpToMessage} />
        )}
        {message.deleted ? (
          <div className="bubble__text bubble__text--deleted">Message deleted</div>
        ) : (
          <div className="bubble__text">
            {renderBody(body, searchQuery, Boolean(emojiClass), onOpenLink)}
          </div>
        )}
        <div className="bubble__meta">
          {message.edited && !message.deleted && <span>edited</span>}
          <span className="bubble__time">{formatTime(message.timestamp)}</span>
          {message.direction === "out" && !message.deleted && <MessageTicks status={message.status} />}
        </div>
      </div>
      {message.direction === "in" && actions}
    </div>
  );
});
