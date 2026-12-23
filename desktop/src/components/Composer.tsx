// Bottom input area: optional reply or edit preview, emoji button, auto-growing
// multiline textarea, send button. ENTER sends; SHIFT+ENTER inserts a newline.
// The emoji picker (emoji-mart) inserts at the caret position. The textarea
// scrolls without a visible scrollbar, like modern chat apps.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Smile, SendHorizontal, X } from "lucide-react";
import { EmojiPicker } from "./EmojiPicker";
import { parseMessageContent, replyPreview } from "@shared/messageText";
import type { ComposeTarget, Theme } from "../types";

interface ComposerProps {
  /** Send or save; false means it failed and the text must stay. */
  onSubmit: (text: string) => Promise<boolean>;
  theme: Theme;
  peerName: string;
  /** The message being replied to or edited, or null. */
  target: ComposeTarget | null;
  onCancelTarget: () => void;
  /** Unsent text, which outlives this component while the chat is locked. */
  draftRef: React.MutableRefObject<string>;
  error: string | null;
}

const MAX_CHARS = 8000;

export function Composer({
  onSubmit,
  theme,
  peerName,
  target,
  onCancelTarget,
  draftRef,
  error,
}: ComposerProps) {
  const [text, setText] = useState(draftRef.current);
  const [busy, setBusy] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const emojiBtnRef = useRef<HTMLButtonElement>(null);

  const editing = target?.kind === "edit" ? target.message : null;

  // An edit borrows the input; the draft comes back when it ends.
  const editedId = editing?.id;
  useEffect(() => {
    if (!editing) return;
    setText(parseMessageContent(editing.content).body);
    return () => setText(draftRef.current);
    // Only when another message is edited, not when its ticks change.
  }, [editedId]);

  const type = (next: string) => {
    setText(next);
    if (!editing) draftRef.current = next;
  };

  useEffect(() => {
    textareaRef.current?.focus();
  }, [target]);

  // Grow with the text, up to a limit.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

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

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    const done = await onSubmit(trimmed);
    setBusy(false);
    // After an edit the draft returns by itself.
    if (done && !editing) type("");
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    } else if (e.key === "Escape" && target && !showEmoji) {
      e.preventDefault();
      onCancelTarget();
    }
  };

  const insertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (!el) {
      type((text + emoji).slice(0, MAX_CHARS));
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = (text.slice(0, start) + emoji + text.slice(end)).slice(0, MAX_CHARS);
    type(next);
    requestAnimationFrame(() => {
      el.focus();
      const caret = start + emoji.length;
      el.setSelectionRange(caret, caret);
    });
  };

  return (
    <div className="composer">
      {showEmoji && (
        <div className="composer__emoji-anchor" ref={anchorRef}>
          <EmojiPicker onPick={insertEmoji} theme={theme} />
        </div>
      )}

      {error && (
        <div className="composer__error" role="alert">
          {error}
        </div>
      )}

      {target && (
        <div className="composer__reply">
          <div className="composer__reply-body">
            <span className="composer__reply-name">
              {editing ? "Edit message" : target.message.direction === "out" ? "You" : peerName}
            </span>
            <span className="composer__reply-text">
              {replyPreview(parseMessageContent(target.message.content).body)}
            </span>
          </div>
          <button
            type="button"
            className="composer__reply-close"
            onClick={onCancelTarget}
            title="Cancel"
            aria-label="Cancel"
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
          onChange={(e) => type(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus
        />

        <button
          type="button"
          className="composer__send"
          onClick={() => void submit()}
          disabled={busy || !text.trim()}
          title={editing ? "Save (Enter)" : "Send (Enter)"}
          aria-label={editing ? "Save message" : "Send message"}
        >
          {editing ? <Check size={20} /> : <SendHorizontal size={20} />}
        </button>
      </div>
    </div>
  );
}
