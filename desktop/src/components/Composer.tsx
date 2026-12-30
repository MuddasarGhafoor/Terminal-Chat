// Bottom input area: optional reply or edit preview, emoji button, auto-growing
// multiline textarea, send button. ENTER sends; SHIFT+ENTER inserts a newline.
// The emoji picker (emoji-mart) inserts at the caret position. The format button
// (or Ctrl+B, Ctrl+I, Ctrl+E) puts marks around the selected text. A line that
// starts with / is a command (see shared/console.ts).

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, File, MapPin, Mic, Paperclip, Smile, SendHorizontal, Type, X } from "lucide-react";
import { waitingText } from "@shared/console";
import { messagePreview } from "@shared/files";
import { typedLanguage } from "@shared/highlight";
import { useCommands, type OuterCommand } from "../hooks/useCommands";
import { CODE_KEYS, FORMATS, MAX_CHARS, useComposer, type ComposerProps } from "../hooks/useComposer";
import type { Theme } from "../types";
import { EmojiPicker } from "./EmojiPicker";

/** The box grows with the text up to this height; for code up to a part of the window. */
const MAX_HEIGHT = 160;
const MAX_CODE_HEIGHT = 0.45;

interface BoxProps extends ComposerProps {
  theme: Theme;
  onCommand: (command: OuterCommand) => string | null;
}

export function Composer(props: BoxProps) {
  const { theme, peerName, target, onCancelTarget, error, waiting, onCommand } = props;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [popover, setPopover] = useState<"emoji" | "format" | "attach" | null>(null);
  const composer = useComposer(props, textareaRef);
  const { text, type, busy, editing, insert, applyFormat, editKey } = composer;
  const hasCode = text.includes("```");
  const { output, closeOutput, enter, complete } = useCommands(composer, onCommand, () => setPopover("emoji"));
  const anchorRef = useRef<HTMLDivElement>(null);
  const buttonsRef = useRef<HTMLDivElement>(null);

  // Grow with the text, up to a limit.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = hasCode ? Math.max(MAX_HEIGHT, window.innerHeight * MAX_CODE_HEIGHT) : MAX_HEIGHT;
    // The border is not part of the scroll height.
    const height = el.scrollHeight + el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(height, max)}px`;
    el.style.overflowY = height > max ? "auto" : "hidden";
  }, [text, hasCode]);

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

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (editKey(e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      enter();
    } else if (e.key === "Escape" && !popover) {
      if (target) onCancelTarget();
      else closeOutput();
    } else if (e.key === "Tab" && !e.shiftKey && text.startsWith("/")) {
      e.preventDefault();
      complete();
    }
  };

  const toggle = (which: NonNullable<typeof popover>) => setPopover((open) => (open === which ? null : which));

  return (
    <div className="composer">
      {popover === "emoji" && (
        <div className="composer__popover" ref={anchorRef}>
          <EmojiPicker onPick={insert} theme={theme} />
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

      {popover === "attach" && (
        <div className="composer__popover menu menu--anchored" role="menu" ref={anchorRef}>
          {(
            [
              ["file", "Files, pictures, videos", File],
              ["location", "Your location", MapPin],
            ] as const
          ).map(([name, label, Icon]) => (
            <button
              key={name}
              type="button"
              role="menuitem"
              className="menu__item"
              onClick={() => {
                setPopover(null);
                onCommand({ name });
              }}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
      )}

      {waiting > 0 && (
        <div className="composer__notice" role="status">
          {waitingText(waiting)}
        </div>
      )}

      {output && (
        <div className={`composer__output ${output.error ? "is-error" : ""}`} role="status">
          {output.text}
        </div>
      )}

      {hasCode && (
        <div className="code__bar">
          <span>{typedLanguage(text) ?? "code"}</span>
          <span>{CODE_KEYS}</span>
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
            <span className={`composer__reply-name ${!editing && target.message.direction === "in" ? "is-peer" : ""}`}>
              {editing ? "Edit message" : target.message.direction === "out" ? "You" : peerName}
            </span>
            <span className="composer__reply-text">
              {messagePreview(target.message.content)}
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
            className={`composer__btn ${popover === "attach" ? "is-active" : ""}`}
            onClick={() => toggle("attach")}
            title="Send a file or your location"
            aria-label="Send a file or your location"
          >
            <Paperclip size={20} />
          </button>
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
          className={`composer__input ${hasCode ? "is-code" : ""}`}
          spellCheck={!hasCode}
          placeholder="Type your message here…"
          value={text}
          maxLength={MAX_CHARS}
          rows={1}
          onChange={(e) => type(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus
        />

        {!editing && !text.trim() ? (
          <button
            type="button"
            className="composer__send"
            onClick={() => onCommand({ name: "voice" })}
            title="Record a voice message"
            aria-label="Record a voice message"
          >
            <Mic size={20} />
          </button>
        ) : (
          <button
            type="button"
            className="composer__send"
            onClick={enter}
            disabled={busy || !text.trim()}
            title={editing ? "Save (Enter)" : "Send (Enter)"}
            aria-label={editing ? "Save message" : "Send message"}
          >
            {editing ? <Check size={20} /> : <SendHorizontal size={20} />}
          </button>
        )}
      </div>
    </div>
  );
}
