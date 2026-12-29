// The last line of the terminal view: messages are typed right below the ones
// before, as in a console. There are no buttons; what they do are commands such
// as /search and /settings (see shared/console.ts).

import { useEffect, useRef, useState } from "react";
import { inputPrompt, linePrefix, waitingText } from "@shared/console";
import { messagePreview } from "@shared/files";
import { highlightTyped, typedLanguage } from "@shared/highlight";
import { useCommands, type OuterCommand } from "../hooks/useCommands";
import { CODE_KEYS, MAX_CHARS, useComposer, type ComposerProps } from "../hooks/useComposer";
import type { Look } from "../types";
import { EmojiDialog } from "./EmojiDialog";
import { PromptLine } from "./PromptLine";

interface TerminalInputProps extends ComposerProps {
  userName: string;
  look: Look;
  onCommand: (command: OuterCommand) => string | null;
}

export function TerminalInput(props: TerminalInputProps) {
  const { userName, peerName, target, onCancelTarget, look, error, waiting, onCommand } = props;
  const fieldRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const [picking, setPicking] = useState(false);
  const composer = useComposer(props, fieldRef);
  const { text, type, editing, insert, editKey } = composer;
  const hasCode = text.includes("```");
  const { output, closeOutput, enter, complete } = useCommands(composer, onCommand, () => setPicking(true));

  // Typing works from anywhere in the window, also after a dialog was closed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.activeElement !== document.body || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key.length === 1) fieldRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editKey(e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      enter();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (target) onCancelTarget();
      else closeOutput();
    } else if (e.key === "Tab") {
      e.preventDefault();
      complete();
    }
  };

  // It ends where the names of the messages end.
  const prompt = inputPrompt(look.lineStyle, userName)
    .trimEnd()
    .padStart(linePrefix(look.lineStyle, userName, 0, look.clock, !look.hidden.includes("time")).trimEnd().length);

  return (
    <div className={`line-input ${hasCode ? "is-code" : ""}`}>
      {waiting > 0 && (
        <div className="line-input__output" role="status">
          {waitingText(waiting)}
        </div>
      )}
      {output && (
        <div className={`line-input__output ${output.error ? "is-error" : ""}`} role="status">
          {output.text}
        </div>
      )}
      {error && (
        <div className="line-input__output is-error" role="alert">
          {error}
        </div>
      )}
      {target && (
        <div className="line-input__target">
          <span>
            {editing ? "edit" : `reply to ${target.message.direction === "out" ? userName : peerName}`}:{" "}
            {messagePreview(target.message.content)}
          </span>
          <button type="button" onClick={onCancelTarget}>
            [cancel]
          </button>
        </div>
      )}
      {hasCode && (
        <div className="code__bar">
          <span>{typedLanguage(text) ?? "code"}</span>
          <span>{CODE_KEYS}</span>
        </div>
      )}
      <PromptLine
        prompt={`${prompt} `}
        value={text}
        onChange={type}
        tokens={hasCode ? highlightTyped(text) : undefined}
        onKeyDown={onKeyDown}
        fieldRef={fieldRef}
        label="Message"
        maxLength={MAX_CHARS}
      />
      {picking && (
        <EmojiDialog
          theme={look.theme}
          label="Emoji"
          onPick={(emoji) => {
            setPicking(false);
            insert(emoji);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
