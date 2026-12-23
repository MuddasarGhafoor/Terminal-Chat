// Bottom input area: optional reply preview, emoji button, auto-growing
// multiline textarea, send button. ENTER sends; SHIFT+ENTER inserts a newline.
// The emoji picker (emoji-mart) inserts at the caret position. The textarea
// scrolls without a visible scrollbar, like modern chat apps.

import { useEffect, useRef, useState } from "react";
import { Smile, SendHorizontal, X } from "lucide-react";
import { EmojiPicker } from "./EmojiPicker";
import { parseMessageContent, replyPreview } from "@shared/messageText";
import type { Message, Theme } from "../types";

interface ComposerProps {
  onSend: (text: string) => void;
  theme: Theme;
  peerName: string;
  /** The message being replied to, or null. */
  replyTo: Message | null;
  /** Dismiss the active reply. */
  onCancelReply: () => void;
  disabled?: boolean;
}

const MAX_CHARS = 8000;

export function Composer({ onSend, theme, peerName, replyTo, onCancelReply, disabled }: ComposerProps) {
  const [text, setText] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const emojiBtnRef = useRef<HTMLButtonElement>(null);

  // Focus the input when a reply is started.
  useEffect(() => {
    if (replyTo) textareaRef.current?.focus();
  }, [replyTo]);

  // Close the emoji popover on outside click / Escape. Attaching on the next
  // tick avoids the opening click immediately closing it.
  useEffect(() => {
    if (!showEmoji) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target)) return;
      if (emojiBtnRef.current?.contains(target)) return;
      setShowEmoji(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowEmoji(false);
    };
    const id = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [showEmoji]);

  const autoGrow = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const doSend = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setText("");
    requestAnimationFrame(() => {
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      doSend();
    } else if (e.key === "Escape" && replyTo && !showEmoji) {
      e.preventDefault();
      onCancelReply();
    }
  };

  const insertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (!el) {
      setText((t) => (t + emoji).slice(0, MAX_CHARS));
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = (text.slice(0, start) + emoji + text.slice(end)).slice(0, MAX_CHARS);
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      const caret = start + emoji.length;
      el.setSelectionRange(caret, caret);
      autoGrow();
    });
  };

  return (
    <div className="composer">
      {showEmoji && (
        <div className="composer__emoji-anchor" ref={anchorRef}>
          <EmojiPicker onPick={insertEmoji} theme={theme} />
        </div>
      )}

      {replyTo && (
        <div className="composer__reply">
          <div className="composer__reply-body">
            <span className="composer__reply-name">
              {replyTo.direction === "out" ? "You" : peerName}
            </span>
            <span className="composer__reply-text">
              {replyPreview(parseMessageContent(replyTo.content).body)}
            </span>
          </div>
          <button
            type="button"
            className="composer__reply-close"
            onClick={onCancelReply}
            title="Cancel reply"
            aria-label="Cancel reply"
          >
            <X size={18} />
          </button>
        </div>
      )}

      <div className="composer__row">
        <button
          ref={emojiBtnRef}
          type="button"
          className={`composer__emoji-btn ${showEmoji ? "is-active" : ""}`}
          onClick={() => setShowEmoji((s) => !s)}
          title="Emoji"
          aria-label="Emoji picker"
        >
          <Smile size={22} />
        </button>

        <textarea
          ref={textareaRef}
          className="composer__input"
          placeholder="Type your message here…"
          value={text}
          maxLength={MAX_CHARS}
          rows={1}
          onChange={(e) => {
            setText(e.target.value);
            autoGrow();
          }}
          onKeyDown={onKeyDown}
          disabled={disabled}
        />

        <button
          type="button"
          className="composer__send"
          onClick={doSend}
          disabled={disabled || !text.trim()}
          title="Send (Enter)"
          aria-label="Send message"
        >
          <SendHorizontal size={20} />
        </button>
      </div>
    </div>
  );
}
