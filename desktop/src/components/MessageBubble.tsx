// One message: quoted original, text, reactions, time, ticks and buttons, as a
// bubble or as a line of the terminal view. Memoized, so a new message or tick
// redraws one message and not the chat.

import { memo } from "react";
import { ChevronDown, Pin, Reply, SmilePlus, Star, type LucideIcon } from "lucide-react";
import { clockTime, linePrefix } from "@shared/console";
import type { Clock, LineStyle, Message, Part, TickStyle } from "../types";
import {
  analyzeEmoji,
  emojiSizeClass,
  parseFormatting,
  parseMessageContent,
} from "@shared/messageText";
import { messagePreview, parseLocation } from "@shared/files";
import { CodeBlock } from "./CodeBlock";
import { FileMessage, LocationMessage, type FileAction } from "./FileMessage";
import type { MenuPosition } from "./MessageMenu";
import { MessageTicks } from "./MessageTicks";

export interface BubbleActions {
  onReply: (msg: Message) => void;
  /** `reactions` opens only the reactions, not the whole menu. Without a position it
      opens in the middle. */
  onMenu: (msg: Message, at: MenuPosition | null, reactions?: boolean) => void;
  onReact: (msg: Message, emoji: string) => void;
  /** Show the quoted original in the chat. */
  onJumpToMessage: (id: string) => void;
  onOpenLink: (url: string) => void;
  onFile: (msg: Message, action: FileAction) => void;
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
  clock: Clock;
  tickStyle: TickStyle;
  /** What is left out beside the message. */
  hidden: readonly Part[];
  /** The search is at this message. */
  match: boolean;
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
  if (!lower.includes(needle)) return text;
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
    if (span.block) {
      return (
        <CodeBlock key={i} code={span.text} lang={span.lang}>
          {typeof node === "string" ? undefined : node}
        </CodeBlock>
      );
    }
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
          : messagePreview(original.content);
  return (
    <button type="button" className="bubble__quote" onClick={() => onJump(id)} disabled={!original}>
      {original && (
        <span className={`bubble__quote-name ${original.direction === "in" ? "is-peer" : ""}`}>
          {original.direction === "out" ? "You" : peerName}
        </span>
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
  clock,
  tickStyle,
  hidden,
  match,
  flash,
  fresh,
  onReply,
  onMenu,
  onReact,
  onJumpToMessage,
  onOpenLink,
  onFile,
}: MessageBubbleProps) {
  const { replyToId, body, file } = parseMessageContent(message.content);
  const emojiClass = message.deleted || file ? "" : emojiSizeClass(analyzeEmoji(body));
  const location = parseLocation(body);

  const menuBelow = (e: React.MouseEvent, reactions = false) => {
    const box = e.currentTarget.getBoundingClientRect();
    onMenu(message, lineStyle && reactions ? null : { x: box.left, y: box.bottom + 2 }, reactions);
  };
  const action = (word: string, label: string, Icon: LucideIcon, run: (e: React.MouseEvent) => void) => (
    <button type="button" className="bubble__action" onClick={run} title={label} aria-label={label}>
      {lineStyle ? word : <Icon size={16} />}
    </button>
  );
  const actions = (
    <div className="bubble__actions">
      {!message.deleted && action("react", "React", SmilePlus, (e) => menuBelow(e, true))}
      {!message.deleted && action("reply", "Reply", Reply, () => onReply(message))}
      {action("more", "More", ChevronDown, menuBelow)}
    </div>
  );

  const out = message.direction === "out";
  const shows = (part: Part) => !hidden.includes(part);
  const marks = shows("marks") && (
    <>
      {message.pinned && <Pin size={11} aria-label="Pinned" />}
      {message.starred && <Star size={11} fill="currentColor" aria-label="Starred" />}
      {message.edited && !message.deleted && <span>edited</span>}
    </>
  );
  const time = shows("time") && <span className="bubble__time">{clockTime(message.timestamp, clock)}</span>;
  const ticks = out && !message.deleted && shows("ticks") && (
    <MessageTicks status={message.status} tickStyle={tickStyle} />
  );
  const reactions = shows("reactions") && <Reactions message={message} peerName={peerName} onReact={onReact} />;
  const quote = replyToId && (
    <Quote id={replyToId} original={original} peerName={peerName} onJump={onJumpToMessage} />
  );
  const text = message.deleted ? (
    "Message deleted"
  ) : file ? (
    <FileMessage
      message={message}
      file={file}
      name={body}
      label={highlight(body, searchQuery)}
      peerName={peerName}
      terminal={lineStyle !== null}
      onFile={onFile}
    />
  ) : location ? (
    <LocationMessage place={location.place} terminal={lineStyle !== null} onOpen={() => onOpenLink(location.url)} />
  ) : emojiClass ? (
    <span className="bubble__emoji">{body}</span>
  ) : (
    renderBody(body, searchQuery, onOpenLink)
  );
  const textClass = `bubble__text ${message.deleted ? "bubble__text--deleted" : ""}`;
  const row = {
    className: `bubble-row bubble-row--${message.direction} ${fresh ? "is-fresh" : ""}`,
    "data-message-id": message.id,
  };
  const bubble = {
    className: `bubble bubble--${message.direction} ${emojiClass} ${match ? "is-match" : ""} ${flash ? "is-flash" : ""}`,
    onContextMenu: (e: React.MouseEvent) => onMenu(message, { x: e.clientX, y: e.clientY }),
  };

  if (lineStyle) {
    // The names on the left and everything about the message on the right are
    // columns, so the texts of both people begin and end at the same points. The
    // buttons take the place of the whole right side.
    return (
      <div {...row}>
        <div {...bubble}>
          <div className="bubble__line">
            <span className="bubble__author">
              {linePrefix(lineStyle, out ? userName : peerName, message.timestamp, clock, shows("time")).trimEnd()}{" "}
            </span>
            {quote}
            <div className={textClass}>{text}</div>
          </div>
          <div className="bubble__side">
            <div className="bubble__info">
              {marks}
              {reactions}
              {/* The other style has the time on the left. */}
              {lineStyle === "path" && time}
              {shows("ticks") && <span className="bubble__ticks">{ticks}</span>}
            </div>
            {actions}
          </div>
        </div>
      </div>
    );
  }

  const hasReactions = shows("reactions") && Boolean(message.myReaction || message.peerReaction);
  return (
    <div {...row} className={`${row.className} ${hasReactions ? "has-reactions" : ""}`}>
      {out && actions}
      <div {...bubble}>
        {quote}
        <div className={textClass}>
          {text}
          {/* Inside the text, so it can sit beside a short last line. */}
          {(time || marks || ticks) && (
            <span className="bubble__meta">
              {marks}
              {time}
              {ticks}
            </span>
          )}
        </div>
        {reactions}
      </div>
      {!out && actions}
    </div>
  );
});
