// The messages with a star, the newest first.

import { useEffect, useState } from "react";
import { StarOff } from "lucide-react";
import { parseMessageContent, replyPreview } from "@shared/messageText";
import { api, errorText } from "../api";
import { useEscape } from "../hooks/useEscape";
import { formatDateSeparator, formatTime } from "../lib/format";
import type { Message } from "../types";

interface StarredDialogProps {
  peerName: string;
  onShow: (id: string) => void;
  onUnstar: (message: Message) => Promise<void>;
  onClose: () => void;
}

export function StarredDialog({ peerName, onShow, onUnstar, onClose }: StarredDialogProps) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEscape(onClose);

  useEffect(() => {
    api.listStarred().then(setMessages, (err) => setError(errorText(err)));
  }, []);

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Starred messages">
      <div className="modal modal--wide">
        <h2 className="modal__title">Starred messages</h2>
        {messages?.length === 0 && (
          <p className="modal__body">Nothing here yet. Right-click a message to star it. Only you can see your stars.</p>
        )}
        <div className="starred">
          {messages?.map((message) => (
            <div key={message.id} className="starred__item">
              <button type="button" className="starred__show" onClick={() => onShow(message.id)}>
                <span className="starred__head">
                  {message.direction === "out" ? "You" : peerName}
                  <span className="starred__time">
                    {formatDateSeparator(message.timestamp)}, {formatTime(message.timestamp)}
                  </span>
                </span>
                <span className="starred__text">{replyPreview(parseMessageContent(message.content).body, 200)}</span>
              </button>
              <button
                type="button"
                className="topbar__icon-btn"
                title="Remove star"
                aria-label="Remove star"
                onClick={() =>
                  void onUnstar(message).then(() => setMessages((prev) => prev && prev.filter((m) => m.id !== message.id)))
                }
              >
                <StarOff size={17} />
              </button>
            </div>
          ))}
        </div>
        {error && <div className="modal__error">{error}</div>}
        <div className="modal__actions">
          <button type="button" className="btn btn--primary" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
