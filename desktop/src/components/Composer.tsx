// Bottom input area: optional reply or edit preview, emoji button, auto-growing
// multiline textarea, send button. ENTER sends; SHIFT+ENTER inserts a newline.
// The emoji picker (emoji-mart) inserts at the caret position. The textarea
// scrolls without a visible scrollbar, like modern chat apps. The format button
// (or Ctrl+B, Ctrl+I, Ctrl+E) puts marks around the selected text.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bold, Check, Code, Italic, Smile, SendHorizontal, SquareCode, Type, X } from "lucide-react";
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
  /** Called now and then while typing. */
  onTyping: () => void;
  error: string | null;
}

const MAX_CHARS = 8000;
/** Tell the other person about typing at most this often. */
const TYPING_EVERY_MS = 5000;

const FORMATS = [
  { label: "Bold", keys: "Ctrl+B", icon: Bold, before: "*", after: "*" },
  { label: "Italic", keys: "Ctrl+I", icon: Italic, before: "_", after: "_" },
  { label: "Code", keys: "Ctrl+E", icon: Code, before: "`", after: "`" },
  { label: "Code block", keys: "", icon: SquareCode, before: "```\n", after: "\n```" },
] as const;
type Format = (typeof FORMATS)[number];

export function Composer({
  onSubmit,
  theme,
  peerName,
  target,
  onCancelTarget,
  draftRef,
  onTyping,
  error,
}: ComposerProps) {
  const [text, setText] = useState(draftRef.current);
  const [busy, setBusy] = useState(false);
  const [popover, setPopover] = useState<"emoji" | "format" | null>(null);
  const typingSentAt = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);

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
    if (next.trim() && Date.now() - typingSentAt.current > TYPING_EVERY_MS) {
      typingSentAt.current = Date.now();
      onTyping();
    }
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

  // Close the popover on outside click / Escape. Attaching on the next
  // tick avoids the opening click immediately closing it.
  useEffect(() => {
    if (!popover) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target)) return;
      if (buttonsRef.current?.contains(target)) return;
      setPopover(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopover(null);
    };
    const id = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [popover]);

  const submit = async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    const done = await onSubmit(trimmed);
    setBusy(false);
    // After an edit the draft returns by itself. Keep what was typed meanwhile.
    const now = textareaRef.current?.value ?? "";
    if (done && !editing && now.startsWith(text)) type(now.slice(text.length));
    // The next text is news again.
    if (done) typingSentAt.current = 0;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    } else if (e.key === "Escape" && target && !popover) {
      e.preventDefault();
      onCancelTarget();
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey) {
      const format = FORMATS.find((f) => f.keys === `Ctrl+${e.key.toUpperCase()}`);
      if (!format) return;
      e.preventDefault();
      applyFormat(format);
    }
  };

  /** Replace the selection; what is selected afterwards counts from its start. */
  const replaceSelection = (change: (selected: string) => { text: string; from: number; to: number }) => {
    const el = textareaRef.current;
    if (!el) return;
    const { selectionStart: start, selectionEnd: end } = el;
    const { text: inserted, from, to } = change(text.slice(start, end));
    const next = text.slice(0, start) + inserted + text.slice(end);
    if (next.length > MAX_CHARS) return;
    type(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + from, start + to);
    });
  };

  const insertEmoji = (emoji: string) =>
    replaceSelection(() => ({ text: emoji, from: emoji.length, to: emoji.length }));

  const applyFormat = ({ before, after }: Format) =>
    replaceSelection((selected) => ({
      text: before + selected + after,
      from: before.length,
      to: before.length + selected.length,
    }));

  const toggle = (which: "emoji" | "format") => setPopover((open) => (open === which ? null : which));

  return (
    <div className="composer">
      {popover === "emoji" && (
        <div className="composer__popover" ref={anchorRef}>
          <EmojiPicker onPick={insertEmoji} theme={theme} />
        </div>
      )}
      {popover === "format" && (
        <div className="composer__popover menu menu--anchored" role="menu" ref={anchorRef}>
          {FORMATS.map((format) => (
            <button
              key={format.label}
              type="button"
              role="menuitem"
              className="menu__item"
              onClick={() => {
                setPopover(null);
                applyFormat(format);
              }}
            >
              <format.icon size={16} />
              {format.label}
              {format.keys && <span className="menu__keys">{format.keys}</span>}
            </button>
          ))}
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
        <div className="composer__buttons" ref={buttonsRef}>
          <button
            type="button"
            className={`composer__btn ${popover === "emoji" ? "is-active" : ""}`}
            onClick={() => toggle("emoji")}
            title="Emoji"
            aria-label="Emoji picker"
          >
            <Smile size={22} />
          </button>
          <button
            type="button"
            className={`composer__btn ${popover === "format" ? "is-active" : ""}`}
            onClick={() => toggle("format")}
            title="Format"
            aria-label="Format text"
          >
            <Type size={19} />
          </button>
        </div>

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
