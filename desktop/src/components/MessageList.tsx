// Scrollable message area with day separators. Older pages load when scrolling
// near the top, without moving what is being read. New messages scroll into
// view unless the user has scrolled up to read history; then a button counts
// them and leads back down.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { parseMessageContent } from "@shared/messageText";
import type { Clock, Message, Part, TickStyle } from "../types";
import { formatDateSeparator, isDifferentDay } from "@shared/format";
import { lineStartWidth } from "./LineStart";
import { MessageBubble, type BubbleActions } from "./MessageBubble";

/** Messages that came in while nobody was looking. */
export interface Unread {
  /** The "New messages" line is above this one. */
  firstId: string;
  lastId: string;
}

interface MessageListProps extends BubbleActions {
  messages: Message[];
  /** Quoted messages by id; null = no longer stored. */
  originals: ReadonlyMap<string, Message | null>;
  /** Marked in the messages; empty when nothing is searched. */
  searchQuery: string;
  /** The match that is looked at. */
  matchId: string | null;
  /** The first page has arrived. */
  loaded: boolean;
  hasMore: boolean;
  unread: Unread | null;
  /** Ids of messages that have just arrived. */
  fresh: ReadonlySet<string>;
  userName: string;
  peerName: string;
  /** Lines of the terminal view instead of bubbles. */
  terminal: boolean;
  clock: Clock;
  tickStyle: TickStyle;
  /** What is left out beside the messages. */
  hidden: readonly Part[];
  /** What is at the right edge in the terminal view: time, dot. */
  atRight: readonly Part[];
  /** What comes right below the newest message. */
  children?: React.ReactNode;
  /** Message to scroll to and highlight for a moment. */
  flashId: string | null;
  onLoadOlder: () => void;
}

/** Load the next page when this close to the top. */
const LOAD_DISTANCE = 600;
/** Closer to the end than this counts as being there. */
const END_DISTANCE = 80;
/** Space above the "New messages" line when it is scrolled to. */
const LINE_MARGIN = 48;

const isAfter = (a: Message, b: Message) =>
  a.timestamp > b.timestamp || (a.timestamp === b.timestamp && a.id > b.id);

export function MessageList({
  messages,
  originals,
  searchQuery,
  matchId,
  loaded,
  hasMore,
  unread,
  fresh,
  userName,
  peerName,
  terminal,
  clock,
  tickStyle,
  hidden,
  atRight,
  children,
  flashId,
  onLoadOlder,
  ...actions
}: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  // The newest message that was on screen; later ones are counted.
  const seen = useRef<Message | null>(null);
  // The last of the new messages that were already shown from the line on.
  const begun = useRef<string | undefined>(undefined);
  // Where the view was before the list changed.
  const before = useRef<{ firstId?: string; lastId?: string; height: number; top: number }>({
    height: 0,
    top: 0,
  });

  const last = messages[messages.length - 1];

  const remember = () => {
    const el = scrollRef.current;
    if (!el) return;
    before.current = {
      firstId: messages[0]?.id,
      lastId: last?.id,
      height: el.scrollHeight,
      top: el.scrollTop,
    };
    const end = el.scrollHeight - el.scrollTop - el.clientHeight < END_DISTANCE;
    if (end && last) seen.current = last;
    setAtEnd(end);
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const end = el.scrollHeight - el.scrollTop - el.clientHeight < END_DISTANCE;
    if (end && !stickToBottom.current) begun.current = last?.id;
    stickToBottom.current = end;
    remember();
    if (hasMore && el.scrollTop < LOAD_DISTANCE) onLoadOlder();
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { firstId, lastId, height, top } = before.current;
    // Whoever sends something wants to see it.
    if (lastId && last?.id !== lastId && last?.direction === "out" && fresh.has(last.id)) {
      stickToBottom.current = true;
    }
    if (stickToBottom.current) {
      const end = el.scrollHeight - el.clientHeight;
      const line = lineRef.current;
      // Begin at the "New messages" line when they do not all fit.
      const news = line && unread?.lastId === last?.id && last?.id !== begun.current;
      const start = news ? line.offsetTop - LINE_MARGIN : end;
      if (news) begun.current = last?.id;
      if (start < end) {
        el.scrollTop = start;
        stickToBottom.current = false;
        const first = messages.findIndex((m) => m.id === unread?.firstId);
        seen.current = messages[first - 1] ?? null;
      } else {
        el.scrollTop = end;
      }
    } else if (firstId && messages[0]?.id !== firstId && messages.some((m) => m.id === firstId)) {
      // Older messages were added above: keep the same ones in view.
      el.scrollTop = top + (el.scrollHeight - height);
    }
    remember();
  }, [messages, unread]);

  // A page that does not fill the window cannot be scrolled, so go on loading.
  useEffect(() => {
    const el = scrollRef.current;
    if (hasMore && el && el.scrollHeight <= el.clientHeight + LOAD_DISTANCE) onLoadOlder();
  }, [messages, hasMore, onLoadOlder]);

  // Keep the newest message in view when the window, the composer or the text
  // size changes.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
      else setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight < END_DISTANCE);
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  // The rest of a long message opens below what was read so far, and the view stays there.
  const onClickCapture = (e: React.MouseEvent) => {
    if ((e.target as Element).closest(".rest-button")) stickToBottom.current = false;
  };

  useEffect(() => {
    if (!flashId) return;
    stickToBottom.current = false;
    const row = scrollRef.current?.querySelector(`[data-message-id="${CSS.escape(flashId)}"]`);
    // In a long message, the part that was searched for.
    (row?.querySelector(".bubble__hl") ?? row)?.scrollIntoView({ block: "center" });
  }, [flashId]);

  const newBelow = atEnd
    ? 0
    : messages.filter((m) => m.direction === "in" && (!seen.current || isAfter(m, seen.current))).length;

  /** The names of both people take as much room as the longer one. */
  const nameWidth =
    terminal && Math.max(...[userName, peerName].map((name) => lineStartWidth(name, { clock, hidden, atRight })));

  return (
    <div className="messages-area">
      <div className="messages" ref={scrollRef} onScroll={onScroll} onClickCapture={onClickCapture}>
        <div
          className="messages__inner"
          style={
            nameWidth
              ? ({ "--name-width": `${nameWidth + 1}ch` } as React.CSSProperties)
              : undefined
          }
        >
          {loaded && messages.length === 0 && (
            <div className="messages__empty">No messages yet. Say hello, end-to-end encrypted.</div>
          )}

          {messages.map((msg, i) => {
            const prev = messages[i - 1];
            const replyToId = parseMessageContent(msg.content).replyToId;
            return (
              <Fragment key={msg.id}>
                {(!prev || isDifferentDay(prev.timestamp, msg.timestamp)) && (
                  <div className="day-separator">
                    <span>{formatDateSeparator(msg.timestamp)}</span>
                  </div>
                )}
                {msg.id === unread?.firstId && (
                  <div className="new-separator" ref={lineRef}>
                    <span>New messages</span>
                  </div>
                )}
                <MessageBubble
                  message={msg}
                  original={replyToId ? originals.get(replyToId) : undefined}
                  searchQuery={searchQuery}
                  userName={userName}
                  peerName={peerName}
                  terminal={terminal}
                  clock={clock}
                  tickStyle={tickStyle}
                  hidden={hidden}
                  atRight={atRight}
                  match={msg.id === matchId}
                  flash={msg.id === flashId}
                  fresh={fresh.has(msg.id)}
                  {...actions}
                />
              </Fragment>
            );
          })}
          {children}
        </div>
      </div>

      {!atEnd && (
        <button
          type="button"
          className="jump"
          onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })}
          title="Newest messages"
          aria-label={newBelow ? `Newest messages, ${newBelow} new` : "Newest messages"}
        >
          <ChevronDown size={20} />
          {newBelow > 0 && <span className="jump__count">{newBelow > 99 ? "99+" : newBelow}</span>}
        </button>
      )}
    </div>
  );
}
