// Scrollable message area with day separators. Older pages load when scrolling
// near the top, without moving what is being read. New messages scroll into
// view unless the user has scrolled up to read history.

import { Fragment, useEffect, useLayoutEffect, useRef } from "react";
import { parseMessageContent } from "@shared/messageText";
import type { Message } from "../types";
import { formatDateSeparator, isDifferentDay } from "../lib/format";
import { MessageBubble, type BubbleActions } from "./MessageBubble";

interface MessageListProps extends BubbleActions {
  messages: Message[];
  /** Quoted messages by id; null = no longer stored. */
  originals: ReadonlyMap<string, Message | null>;
  searchQuery: string;
  /** The first page has arrived. */
  loaded: boolean;
  hasMore: boolean;
  peerName: string;
  /** Message to scroll to and highlight for a moment. */
  flashId: string | null;
  onLoadOlder: () => void;
}

/** Load the next page when this close to the top. */
const LOAD_DISTANCE = 600;

export function MessageList({
  messages,
  originals,
  searchQuery,
  loaded,
  hasMore,
  peerName,
  flashId,
  onLoadOlder,
  ...actions
}: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  // Where the view was before the list changed.
  const before = useRef<{ firstId?: string; height: number; top: number }>({ height: 0, top: 0 });

  const remember = () => {
    const el = scrollRef.current;
    if (el) before.current = { firstId: messages[0]?.id, height: el.scrollHeight, top: el.scrollTop };
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    remember();
    if (hasMore && el.scrollTop < LOAD_DISTANCE) onLoadOlder();
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { firstId, height, top } = before.current;
    if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    } else if (firstId && messages[0]?.id !== firstId && messages.some((m) => m.id === firstId)) {
      // Older messages were added above: keep the same ones in view.
      el.scrollTop = top + (el.scrollHeight - height);
    }
    remember();
  }, [messages]);

  // A page that does not fill the window cannot be scrolled, so go on loading.
  useEffect(() => {
    const el = scrollRef.current;
    if (hasMore && el && el.scrollHeight <= el.clientHeight + LOAD_DISTANCE) onLoadOlder();
  }, [messages, hasMore, onLoadOlder]);

  // Keep the newest message in view when the window or the composer resizes.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!flashId) return;
    stickToBottom.current = false;
    scrollRef.current
      ?.querySelector(`[data-message-id="${CSS.escape(flashId)}"]`)
      ?.scrollIntoView({ block: "center" });
  }, [flashId]);

  return (
    <div className="messages" ref={scrollRef} onScroll={onScroll}>
      <div className="messages__inner">
        {loaded && messages.length === 0 && (
          <div className="messages__empty">
            {searchQuery ? "No messages match your search." : "No messages yet. Say hello, end-to-end encrypted."}
          </div>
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
              <MessageBubble
                message={msg}
                original={replyToId ? originals.get(replyToId) : undefined}
                searchQuery={searchQuery}
                peerName={peerName}
                flash={msg.id === flashId}
                {...actions}
              />
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
