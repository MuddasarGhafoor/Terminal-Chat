// One message: bubble, quoted original, time and ticks, reactions, and the
// buttons beside it. Memoized, so a new message or tick redraws one bubble and not the chat.

import { memo } from "react";
import { ChevronDown, Pin, Reply, SmilePlus, Star } from "lucide-react";
import { linePrefix } from "@shared/console";
import type { LineStyle, Message } from "../types";
import { formatTime } from "../lib/format";
import {
  analyzeEmoji,
  emojiSizeClass,
  parseFormatting,
  parseMessageContent,
  replyPreview,
} from "@shared/messageText";
import type { MenuPosition } from "./MessageMenu";
import { MessageTicks } from "./MessageTicks";

export interface BubbleActions {
  onReply: (msg: Message) => void;
  /** `reactions` opens only the reactions, not the whole menu. */
  onMenu: (msg: Message, at: MenuPosition, reactions?: boolean) => void;
  onReact: (msg: Message, emoji: string) => void;
  /** Show the quoted original in the chat. */
  onJumpToMessage: (id: string) => void;
  onOpenLink: (url: string) => void;
}

interface MessageBubbleProps extends BubbleActions {
  message: Message;
  /** The quoted message; undefined while it is looked up, null when gone. */
  original: Message | null | undefined;
  searchQuery: string;
  userName: string;
  peerName: string;
  /** How a line of the terminal view starts; null shows a bubble. */
  lineStyle: LineStyle | null;
  flash: boolean;
  /** It has just arrived, so it moves into place. */
  fresh: boolean;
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

/** Render a message body: formatting, links and marked search matches. */
function renderBody(body: string, query: string, onOpenLink: (url: string) => void): React.ReactNode {
  return parseFormatting(body).map((span, i) => {
    let node = highlight(span.text, query);
    if (span.block) return <pre key={i} className="bubble__code-block">{node}</pre>;
    if (span.code) return <code key={i} className="bubble__code">{node}</code>;
    if (span.href) {
      const open = (e: React.MouseEvent) => {
        e.preventDefault();
        if (e.button !== 2) onOpenLink(span.href!);
      };
      node = (
        <a className="bubble__link" href={span.href} onClick={open} onAuxClick={open}>
          {node}
        </a>
      );
    }
    if (span.italic) node = <em>{node}</em>;
    if (span.bold) node = <strong>{node}</strong>;
    return <span key={i}>{node}</span>;
  });
}

/** Reactions of both people; the same emoji twice becomes one with a count. */
function Reactions({ message, peerName, onReact }: { message: Message; peerName: string; onReact: BubbleActions["onReact"] }) {
  const { myReaction: mine, peerReaction: theirs } = message;
  if (!mine && !theirs) return null;
  const both = mine === theirs;
  const chip = (emoji: string, own: boolean, title: string, text: string) => (
    <button
      type="button"
      className={`reactions__chip ${own ? "is-mine" : ""}`}
      title={title}
      onClick={() => onReact(message, own ? "" : emoji)}
    >
      {text}
    </button>
  );
  return (
    <div className="reactions">
      {both && mine && chip(mine, true, `You and ${peerName}`, `${mine} 2`)}
      {!both && theirs && chip(theirs, false, peerName, theirs)}
      {!both && mine && chip(mine, true, "You", mine)}
    </div>
  );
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
  userName,
  peerName,
  lineStyle,
  flash,
  fresh,
  onReply,
  onMenu,
  onReact,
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
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            onMenu(message, { x: box.left, y: box.bottom + 2 }, true);
          }}
          title="React"
          aria-label="React to message"
          aria-haspopup="menu"
        >
          <SmilePlus size={16} />
        </button>
      )}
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

  const hasReactions = Boolean(message.myReaction || message.peerReaction);
  const out = message.direction === "out";

  // Inside the text, so it can sit beside a short last line.
  const meta = (
    <span className="bubble__meta">
      {message.pinned && <Pin size={11} aria-label="Pinned" />}
      {message.starred && <Star size={11} fill="currentColor" aria-label="Starred" />}
      {message.edited && !message.deleted && <span>edited</span>}
      {(!lineStyle || lineStyle === "path") && (
        <span className="bubble__time">{formatTime(message.timestamp)}</span>
      )}
      {out && !message.deleted && <MessageTicks status={message.status} />}
    </span>
  );

  return (
    <div
      className={`bubble-row bubble-row--${message.direction} ${hasReactions ? "has-reactions" : ""} ${fresh ? "is-fresh" : ""}`}
      data-message-id={message.id}
    >
      {out && actions}
      <div
        className={`bubble bubble--${message.direction} ${emojiClass} ${flash ? "is-flash" : ""}`}
        onContextMenu={(e) => onMenu(message, { x: e.clientX, y: e.clientY })}
      >
        {replyToId && (
          <Quote id={replyToId} original={original} peerName={peerName} onJump={onJumpToMessage} />
        )}
        <div className={`bubble__text ${message.deleted ? "bubble__text--deleted" : ""}`}>
          {lineStyle && (
            <span className="bubble__author">
              {linePrefix(lineStyle, out ? userName : peerName, message.timestamp)}
            </span>
          )}
          {message.deleted
            ? "Message deleted"
            : emojiClass
              ? <span className="bubble__emoji">{body}</span>
              : renderBody(body, searchQuery, onOpenLink)}
          {meta}
        </div>
        <Reactions message={message} peerName={peerName} onReact={onReact} />
      </div>
      {!out && actions}
    </div>
  );
});
