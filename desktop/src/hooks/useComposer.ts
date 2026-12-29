// What the message box and the typing line of the terminal view have in common:
// the unsent text, borrowing the field for an edit, telling about typing, putting
// text or marks at the cursor, and writing code.

import { useEffect, useRef, useState } from "react";
import { Bold, Code, Italic, SquareCode } from "lucide-react";
import { closeCodeBlock, endsInCodeBlock, parseMessageContent } from "@shared/messageText";
import type { ComposeTarget } from "../types";

export interface ComposerProps {
  /** Send or save; false means it failed and the text must stay. */
  onSubmit: (text: string) => Promise<boolean>;
  peerName: string;
  /** The message being replied to or edited, or null. */
  target: ComposeTarget | null;
  onCancelTarget: () => void;
  /** Unsent text, which outlives the field while the chat is locked. */
  draftRef: React.MutableRefObject<string>;
  /** Called now and then while typing. */
  onTyping: () => void;
  error: string | null;
  /** Messages that wait because the relay is full. */
  waiting: number;
}

export const MAX_CHARS = 8000;
/** Tell the other person about typing at most this often. */
const TYPING_EVERY_MS = 5000;
/** Tab adds this many spaces in a code block. */
const INDENT = 4;

/** The keys that work differently in a code block. */
export const CODE_KEYS = "Enter: new line · Tab: indent · Ctrl+Enter: send";

export const FORMATS = [
  { label: "Bold", keys: "Ctrl+B", icon: Bold, before: "*", after: "*" },
  { label: "Italic", keys: "Ctrl+I", icon: Italic, before: "_", after: "_" },
  { label: "Code", keys: "Ctrl+E", icon: Code, before: "`", after: "`" },
  { label: "Code block", keys: "", icon: SquareCode, before: "```\n", after: "\n```" },
] as const;
export type Format = (typeof FORMATS)[number];

export function useComposer(
  { onSubmit, target, draftRef, onTyping }: ComposerProps,
  fieldRef: React.RefObject<HTMLTextAreaElement>
) {
  const [text, setText] = useState(draftRef.current);
  const [busy, setBusy] = useState(false);
  const typingSentAt = useRef(0);

  const editing = target?.kind === "edit" ? target.message : null;

  // An edit borrows the field; the draft comes back when it ends.
  const editedId = editing?.id;
  useEffect(() => {
    if (!editing) return;
    setText(parseMessageContent(editing.content).body);
    return () => setText(draftRef.current);
    // Only when another message is edited, not when its ticks change.
  }, [editedId]);

  useEffect(() => {
    fieldRef.current?.focus();
  }, [target]);

  /** Commands are no message, so the other person is not told about them. */
  const type = (next: string, quiet = next.startsWith("/")) => {
    setText(next);
    if (!editing) draftRef.current = next;
    if (!quiet && next.trim() && Date.now() - typingSentAt.current > TYPING_EVERY_MS) {
      typingSentAt.current = Date.now();
      onTyping();
    }
  };

  const submit = async (message: string) => {
    if (!message || busy) return;
    setBusy(true);
    const done = await onSubmit(closeCodeBlock(message));
    setBusy(false);
    // After an edit the draft returns by itself. Keep what was typed meanwhile.
    const now = fieldRef.current?.value ?? "";
    if (done && !editing && now.startsWith(text)) type(now.slice(text.length));
    // The next text is news again.
    if (done) typingSentAt.current = 0;
  };

  /** Replace a part of the text; what is selected afterwards counts from its start. */
  const replace = (start: number, end: number, added: string, from = added.length, to = from) => {
    const el = fieldRef.current;
    if (!el || text.length - (end - start) + added.length > MAX_CHARS) return;
    el.focus();
    el.setSelectionRange(start, end);
    // As if it was typed, so Ctrl+Z takes it back. The field tells about the change.
    document.execCommand(added ? "insertText" : "delete", false, added);
    el.setSelectionRange(start + from, start + to);
  };

  const insert = (added: string) => {
    const el = fieldRef.current;
    if (el) replace(el.selectionStart, el.selectionEnd, added);
  };

  const applyFormat = ({ before, after }: Format) => {
    const el = fieldRef.current;
    if (!el) return;
    const { selectionStart: start, selectionEnd: end } = el;
    replace(start, end, before + text.slice(start, end) + after, before.length, before.length + end - start);
  };

  /** Ctrl+B, Ctrl+I and Ctrl+E. */
  const formatKey = (e: React.KeyboardEvent): boolean => {
    if (!e.ctrlKey || e.shiftKey || e.altKey) return false;
    const format = FORMATS.find((f) => f.keys === `Ctrl+${e.key.toUpperCase()}`);
    if (!format) return false;
    applyFormat(format);
    return true;
  };

  /** In a code block Enter and Tab work as in an editor. */
  const codeKey = (e: React.KeyboardEvent): boolean => {
    const el = fieldRef.current;
    if (!el || (e.key !== "Enter" && e.key !== "Tab") || e.ctrlKey || e.altKey || e.metaKey) return false;
    const { selectionStart: start, selectionEnd: end } = el;
    if (!endsInCodeBlock(text.slice(0, start))) return false;
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    if (e.key === "Enter") {
      insert("\n" + /^[ \t]*/.exec(text.slice(lineStart, start))![0]);
    } else if (start === end && !e.shiftKey) {
      insert(" ".repeat(INDENT - ((start - lineStart) % INDENT)));
    } else {
      // Move whole lines.
      const lines = text.slice(lineStart, end);
      const moved = e.shiftKey
        ? lines.replace(new RegExp(`^(?: {1,${INDENT}}|\\t)`, "gm"), "")
        : lines.replace(/^(?=.)/gm, " ".repeat(INDENT));
      if (moved !== lines) replace(lineStart, end, moved, start === end ? moved.length : 0, moved.length);
    }
    return true;
  };

  /** The keys that work the same in every view; true when it was one of them. */
  const editKey = (e: React.KeyboardEvent): boolean => {
    const handled = formatKey(e) || codeKey(e);
    if (handled) e.preventDefault();
    return handled;
  };

  return { text, type, busy, editing, submit, insert, applyFormat, editKey };
}
