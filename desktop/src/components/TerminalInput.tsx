// The last line of the terminal view: messages are typed right below the ones
// before, as in a console. There are no buttons; what they do are commands such
// as /search and /settings (see shared/console.ts).

import { useEffect, useRef, useState } from "react";
import {
  chatHelp,
  completeChat,
  inputPrompt,
  parseChat,
  waitingText,
  type ChatCommand,
} from "@shared/console";
import { parseMessageContent, replyPreview } from "@shared/messageText";
import { MAX_CHARS, useComposer, type ComposerProps } from "../hooks/useComposer";
import type { LineStyle, Theme } from "../types";
import { EmojiDialog } from "./EmojiDialog";
import { PromptLine } from "./PromptLine";

/** The commands that are not dealt with here. */
export type OuterCommand = Exclude<ChatCommand, { name: "emoji" | "help" | "clear" }>;

interface TerminalInputProps extends ComposerProps {
  userName: string;
  lineStyle: LineStyle;
  theme: Theme;
  /** Runs a command; the answer is shown above the line. */
  onCommand: (command: OuterCommand) => string | null;
}

export function TerminalInput(props: TerminalInputProps) {
  const { userName, peerName, target, onCancelTarget, lineStyle, theme, error, waiting, onCommand } = props;
  const fieldRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const { text, type, editing, submit, insert, formatKey } = useComposer(props, fieldRef);
  /** The answer to the last command. */
  const [output, setOutput] = useState<{ error: boolean; lines: string[] } | null>(null);
  const [picking, setPicking] = useState(false);

  // Typing works from anywhere in the window, also after a dialog was closed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.activeElement !== document.body || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key.length === 1) fieldRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const run = (command: ChatCommand) => {
    setOutput(null);
    if (command.name === "help") setOutput({ error: false, lines: chatHelp(false) });
    else if (command.name === "emoji") setPicking(true);
    else if (command.name !== "clear") {
      const answer = onCommand(command);
      if (answer) setOutput({ error: false, lines: [answer] });
    }
  };

  const enter = () => {
    const line = text.trim();
    // An edit is always text.
    const parsed = editing ? { text: line } : parseChat(line);
    if ("error" in parsed) {
      setOutput({ error: true, lines: [parsed.error] });
    } else if ("command" in parsed) {
      type("");
      run(parsed.command);
    } else {
      setOutput(null);
      void submit(parsed.text);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      enter();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (target) onCancelTarget();
      else if (output) setOutput(null);
    } else if (e.key === "Tab") {
      e.preventDefault();
      type(completeChat(text), true);
    } else {
      formatKey(e);
    }
  };

  return (
    <div className="line-input">
      {waiting > 0 && (
        <div className="line-input__output" role="status">
          {waitingText(waiting)}
        </div>
      )}
      {output && (
        <div className={`line-input__output ${output.error ? "is-error" : ""}`} role="status">
          {output.lines.join("\n")}
        </div>
      )}
      {error && (
        <div className="line-input__output is-error" role="alert">
          {error}
        </div>
      )}
      {target && (
        <div className="line-input__target">
          {editing ? "edit" : `reply to ${target.message.direction === "out" ? userName : peerName}`}:{" "}
          {replyPreview(parseMessageContent(target.message.content).body)}{" "}
          <button type="button" onClick={onCancelTarget}>
            [cancel]
          </button>
        </div>
      )}
      <PromptLine
        prompt={inputPrompt(lineStyle, userName)}
        value={text}
        onChange={(next) => type(next, next.startsWith("/"))}
        onKeyDown={onKeyDown}
        fieldRef={fieldRef}
        label="Message"
        maxLength={MAX_CHARS}
      />
      {picking && (
        <EmojiDialog
          theme={theme}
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
