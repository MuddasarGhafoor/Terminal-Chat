// What the message box and the typing line of the terminal view have in common:
// the unsent text, borrowing the field for an edit, telling about typing, and
// putting text or marks at the cursor.

import { useEffect, useRef, useState } from "react";
import { Bold, Code, Italic, SquareCode } from "lucide-react";
import { parseMessageContent } from "@shared/messageText";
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

  /** `quiet` text is no message yet, so the other person is not told. */
  const type = (next: string, quiet = false) => {
    setText(next);
    if (!editing) draftRef.current = next;
    if (!quiet && next.trim() && Date.now() - typingSentAt.current > TYPING_EVERY_MS) {
      typingSentAt.current = Date.now();
      onTyping();
    }
  };

  const submit = async (message = text.trim()) => {
    if (!message || busy) return;
    setBusy(true);
    const done = await onSubmit(message);
    setBusy(false);
    // After an edit the draft returns by itself. Keep what was typed meanwhile.
    const now = fieldRef.current?.value ?? "";
    if (done && !editing && now.startsWith(text)) type(now.slice(text.length));
    // The next text is news again.
    if (done) typingSentAt.current = 0;
  };

  /** Replace the selection; what is selected afterwards counts from its start. */
  const replaceSelection = (change: (selected: string) => { text: string; from: number; to: number }) => {
    const el = fieldRef.current;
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

  const insert = (added: string) =>
    replaceSelection(() => ({ text: added, from: added.length, to: added.length }));

  const applyFormat = ({ before, after }: Format) =>
    replaceSelection((selected) => ({
      text: before + selected + after,
      from: before.length,
      to: before.length + selected.length,
    }));

  /** Ctrl+B, Ctrl+I and Ctrl+E; true when the key was one of them. */
  const formatKey = (e: React.KeyboardEvent): boolean => {
    if (!e.ctrlKey || e.shiftKey || e.altKey) return false;
    const format = FORMATS.find((f) => f.keys === `Ctrl+${e.key.toUpperCase()}`);
    if (!format) return false;
    e.preventDefault();
    applyFormat(format);
    return true;
  };

  return { text, type, busy, editing, submit, insert, applyFormat, formatKey };
}
