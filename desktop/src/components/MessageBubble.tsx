// One message: quoted original, text, reactions, time, ticks and buttons, as a
// bubble or as a line of the terminal view. Memoized, so a new message or tick
// redraws one message and not the chat.

import { memo } from "react";
import { ChevronDown, Pencil, Pin, Reply, SmilePlus, Star, type LucideIcon } from "lucide-react";
import { clockTime } from "@shared/console";
import type { Clock, Message, Part, TickStyle } from "../types";
import {
  analyzeEmoji,
  emojiSizeClass,
  parseFormatting,
  parseMessageContent,
  type TextSpan,
} from "@shared/messageText";
import { liveUntil, messagePreview, parseLocation } from "@shared/files";
import type { FileAction } from "@shared/fileStatus";
import { CodeBlock } from "./CodeBlock";
import { FileMessage, LiveLocation, LocationMessage } from "./FileMessage";
import { LineEnd, LineStart } from "./LineStart";
import { keepFocus, LongText } from "./LongText";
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
  onFile: (msg: Message, action: FileAction) => void;
}

interface MessageBubbleProps extends BubbleActions {
  message: Message;
  /** The quoted message; undefined while it is looked up, null when gone. */
  original: Message | null | undefined;
  searchQuery: string;
  userName: string;
  peerName: string;
  /** A line of the terminal view instead of a bubble. */
  terminal: boolean;
  clock: Clock;
  tickStyle: TickStyle;
  /** What is left out beside the message. */
  hidden: readonly Part[];
  /** What is at the right edge in the terminal view: time, dot. */
  atRight: readonly Part[];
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

/** Render a message body: formatting, links and marked search matches. A block of code
    and the texts around it are shortened on their own, so none is cut in the middle. */
function renderBody(body: string, query: string, onOpenLink: (url: string) => void): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let run: TextSpan[] = [];
  const endRun = () => {
    if (!run.length) return;
    const text = run.map((span) => span.text).join("");
    const found = run.some((span) => typeof highlight(span.text, query) !== "string");
    parts.push(
      <LongText key={parts.length} text={text} whole={found}>
        {renderSpans(run, query, onOpenLink)}
      </LongText>
    );
    run = [];
  };
  for (const span of parseFormatting(body)) {
    if (!span.block) {
      run.push(span);
      continue;
    }
    endRun();
    const node = highlight(span.text, query);
    parts.push(
      <CodeBlock key={parts.length} code={span.text} lang={span.lang}>
        {typeof node === "string" ? undefined : node}
      </CodeBlock>
    );
  }
  endRun();
  return parts;
}

function renderSpans(spans: TextSpan[], query: string, onOpenLink: (url: string) => void): React.ReactNode {
  return spans.map((span, i) => {
    let node = highlight(span.text, query);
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

/** In the terminal view the reactions are one word below the text. Pointing at it shows
    them, and a click takes yours back. */
function Reacted({ message, peerName, onReact }: { message: Message; peerName: string; onReact: BubbleActions["onReact"] }) {
  const { myReaction: mine, peerReaction: theirs } = message;
  const list =
    mine === theirs
      ? [{ emoji: mine, who: `You and ${peerName}` }]
      : [
          { emoji: theirs, who: peerName },
          { emoji: mine, who: "You" },
        ].filter(({ emoji }) => emoji);
  return (
    <button
      type="button"
      className="reacted"
      aria-disabled={!mine}
      onMouseDown={keepFocus}
      onClick={() => mine && onReact(message, "")}
    >
      [reacted]
      <span className="reacted__list">
        {list.map(({ emoji, who }) => (
          <span key={who}>
            <i>{emoji}</i> {who}
          </span>
        ))}
        {mine && <span className="reacted__hint">click to remove yours</span>}
      </span>
    </button>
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
  terminal,
  clock,
  tickStyle,
  hidden,
  atRight,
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
  const live = liveUntil(message);
  // Ending a live location is no edit that anyone has to know about.
  const edited = message.edited && !message.deleted && live === null;

  const menuBelow = (e: React.MouseEvent, reactions = false) => {
    const box = e.currentTarget.getBoundingClientRect();
    // The words are at the right side, so the reactions end where their word ends.
    const x = terminal && reactions ? box.right : box.left;
    onMenu(message, { x, y: box.bottom + 2, above: box.top - 2 }, reactions);
  };
  const action = (word: string, label: string, Icon: LucideIcon, run: (e: React.MouseEvent) => void) => (
    <button type="button" className="bubble__action" onClick={run} title={label} aria-label={label}>
      {terminal ? word : <Icon size={16} />}
    </button>
  );
  const react = !message.deleted && action("react", "React", SmilePlus, (e) => menuBelow(e, true));
  const reply = !message.deleted && action("reply", "Reply", Reply, () => onReply(message));
  const more = action("more", "More", ChevronDown, menuBelow);

  const out = message.direction === "out";
  const shows = (part: Part) => !hidden.includes(part);
  const hasReactions = shows("reactions") && Boolean(message.myReaction || message.peerReaction);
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
      terminal={terminal}
      onFile={onFile}
    />
  ) : live !== null ? (
    <LiveLocation until={live} clock={clock} terminal={terminal} />
  ) : location ? (
    <LocationMessage place={location.place} terminal={terminal} onOpen={() => onOpenLink(location.url)} />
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

  if (terminal) {
    // What a line starts with is made of columns, so the texts of both people begin at
    // the same point. The buttons, the marks, and time and dot when they are at the right
    // are columns too, beside the last line of the text. Each is always equally wide, so
    // what one message has moves nothing. Pointing at it only changes the buttons.
    const look = { clock, hidden, atRight };
    return (
      <div {...row}>
        <div {...bubble}>
          <div className="bubble__line">
            <span className="bubble__author">
              <LineStart name={out ? userName : peerName} look={look} message={message} />
            </span>
            {quote}
            <div className={textClass}>{text}</div>
            {hasReactions && (
              <div className="bubble__reacted">
                <Reacted message={message} peerName={peerName} onReact={onReact} />
              </div>
            )}
          </div>
          <div className="bubble__actions">
            {reply}
            {react}
            {more}
          </div>
        </div>
        <div className="bubble__edge" onContextMenu={bubble.onContextMenu}>
          {shows("marks") && (
            <div className="bubble__marks">
              {message.starred && (
                <span className="bubble__mark" title="Starred">
                  <Star size="1em" fill="currentColor" aria-label="Starred" />
                </span>
              )}
              {message.pinned && (
                <span className="bubble__mark" title="Pinned">
                  <Pin size="1em" aria-label="Pinned" />
                </span>
              )}
              {edited && (
                <span className="bubble__mark" title="Edited">
                  <Pencil size="1em" aria-label="Edited" />
                </span>
              )}
            </div>
          )}
          <LineEnd look={look} message={message} />
        </div>
      </div>
    );
  }

  const marks = shows("marks") && (
    <>
      {message.pinned && <Pin size={11} aria-label="Pinned" />}
      {message.starred && <Star size={11} fill="currentColor" aria-label="Starred" />}
      {edited && <span>edited</span>}
    </>
  );
  const time = shows("time") && <span className="bubble__time">{clockTime(message.timestamp, clock)}</span>;
  const ticks = out && !message.deleted && shows("ticks") && (
    <MessageTicks status={message.status} tickStyle={tickStyle} />
  );
  const actions = (
    <div className="bubble__actions">
      {react}
      {reply}
      {more}
    </div>
  );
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
        {hasReactions && <Reactions message={message} peerName={peerName} onReact={onReact} />}
      </div>
      {!out && actions}
    </div>
  );
});
