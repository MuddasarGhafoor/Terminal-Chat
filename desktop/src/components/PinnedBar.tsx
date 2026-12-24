// The pinned messages, above the chat. Clicking shows the message; with more
// than one, each click goes on to the next.

import { useState } from "react";
import { Pin, X } from "lucide-react";
import { parseMessageContent, replyPreview } from "@shared/messageText";
import type { Message } from "../types";

interface PinnedBarProps {
  /** The one that was pinned last comes first. */
  messages: Message[];
  onShow: (id: string) => void;
  onUnpin: (message: Message) => void;
}

export function PinnedBar({ messages, onShow, onUnpin }: PinnedBarProps) {
  const [index, setIndex] = useState(0);
  if (!messages.length) return null;
  const at = index % messages.length;
  const message = messages[at];
  return (
    <div className="pinned">
      <button
        type="button"
        className="pinned__show"
        onClick={() => {
          onShow(message.id);
          setIndex(at + 1);
        }}
      >
        <Pin size={15} aria-hidden />
        <span className="pinned__label">
          {messages.length > 1 ? `Pinned ${at + 1} of ${messages.length}` : "Pinned"}
        </span>
        <span className="pinned__text">{replyPreview(parseMessageContent(message.content).body)}</span>
      </button>
      <button type="button" className="pinned__close" onClick={() => onUnpin(message)} title="Unpin" aria-label="Unpin">
        <X size={16} />
      </button>
    </div>
  );
}
