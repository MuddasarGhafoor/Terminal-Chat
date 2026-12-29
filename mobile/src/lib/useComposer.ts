// What the message box and the typing line of the terminal view have in common, like
// desktop/src/hooks/useComposer.ts: the unsent text, borrowing the field for an edit,
// telling about typing, putting text or marks at the cursor, and writing code.

import {useEffect, useRef, useState} from 'react';
import type {TextInputInstance, TextInputProps} from 'react-native';
import {Bold, Code, Italic, SquareCode} from 'lucide-react-native';
import {closeCodeBlock, endsInCodeBlock, parseMessageContent} from '@shared/messageText';
import type {Message} from '@shared/types';

/** What the text is for, besides a new message. */
export interface ComposeTarget {
  kind: 'reply' | 'edit';
  message: Message;
}

export interface ComposerProps {
  /** Send or save; false means it failed and the text must stay. */
  onSubmit: (text: string) => Promise<boolean>;
  peerName: string;
  /** The message being replied to or edited, or null. */
  target: ComposeTarget | null;
  onCancelTarget: () => void;
  /** Unsent text, which outlives the field while the chat is locked. */
  draftRef: React.RefObject<string>;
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
  {label: 'Bold', icon: Bold, before: '*', after: '*'},
  {label: 'Italic', icon: Italic, before: '_', after: '_'},
  {label: 'Code', icon: Code, before: '`', after: '`'},
  {label: 'Code block', icon: SquareCode, before: '```\n', after: '\n```'},
] as const;
export type Format = (typeof FORMATS)[number];

export function useComposer(
  {onSubmit, target, draftRef, onTyping}: ComposerProps,
  fieldRef: React.RefObject<TextInputInstance | null>,
) {
  // eslint-disable-next-line react-hooks/refs -- only what it begins with
  const [text, setText] = useState(() => draftRef.current);
  const [busy, setBusy] = useState(false);
  const [caret, setCaret] = useState(text.length);
  const typingSentAt = useRef(0);
  const selection = useRef({start: text.length, end: text.length});
  /** What was typed last, also while a message is on its way. */
  const newest = useRef(text);

  const editing = target?.kind === 'edit' ? target.message : null;
  const put = (next: string) => {
    newest.current = next;
    setText(next);
  };

  // An edit borrows the field; the draft comes back when it ends.
  const editedId = editing?.id;
  useEffect(() => {
    if (!editing) return;
    put(parseMessageContent(editing.content).body);
    return () => put(draftRef.current);
    // Only when another message is edited, not when its ticks change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editedId]);

  useEffect(() => {
    if (target) fieldRef.current?.focus();
  }, [target, fieldRef]);

  /** Commands are no message, so the other person is not told about them. */
  const type = (value: string, quiet = value.startsWith('/')) => {
    const next = value.slice(0, MAX_CHARS);
    put(next);
    if (!editing) draftRef.current = next;
    if (!quiet && next.trim() && Date.now() - typingSentAt.current > TYPING_EVERY_MS) {
      typingSentAt.current = Date.now();
      onTyping();
    }
  };

  const select = (start: number, end = start) => {
    selection.current = {start, end};
    setCaret(end);
    // The field has to get the new text first.
    setTimeout(() => fieldRef.current?.setSelection(start, end), 0);
  };

  /** The keyboard changed the text. */
  const change = (next: string) => {
    const {start, end} = selection.current;
    const enter = start === end && next.length === text.length + 1 && next[start] === '\n';
    if (enter && endsInCodeBlock(text.slice(0, start))) {
      // In a code block the next line begins below the start of this one.
      const line = text.slice(text.lastIndexOf('\n', start - 1) + 1, start);
      const indent = /^[ \t]*/.exec(line)![0];
      if (indent) {
        type(next.slice(0, start + 1) + indent + next.slice(start + 1));
        select(start + 1 + indent.length);
        return;
      }
    }
    type(next);
  };

  const submit = async (message: string) => {
    if (!message || busy) return;
    setBusy(true);
    const done = await onSubmit(closeCodeBlock(message));
    setBusy(false);
    if (!done) return;
    // The next text is news again.
    typingSentAt.current = 0;
    // After an edit the draft returns by itself. Keep what was typed meanwhile.
    if (!editing && newest.current.startsWith(text)) type(newest.current.slice(text.length), true);
  };

  /** Put something around what is selected, or at the cursor. */
  const around = (before: string, after: string) => {
    const {start, end} = selection.current;
    if (text.length + before.length + after.length > MAX_CHARS) return;
    type(text.slice(0, start) + before + text.slice(start, end) + after + text.slice(end));
    if (after) select(start + before.length, end + before.length);
    else select(end + before.length);
    fieldRef.current?.focus();
  };

  const field = {
    onChangeText: change,
    onSelectionChange: e => {
      selection.current = e.nativeEvent.selection;
      setCaret(e.nativeEvent.selection.end);
    },
    multiline: true,
    maxLength: MAX_CHARS,
  } satisfies TextInputProps;

  return {
    text,
    type,
    busy,
    editing,
    submit,
    field,
    /** The cursor is in a block of code, where Enter begins a new line. */
    inCode: endsInCodeBlock(text.slice(0, caret)),
    insert: (added: string) => around(added, ''),
    applyFormat: ({before, after}: Format) => around(before, after),
  };
}
