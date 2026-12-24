// What the message box and the typing line of the terminal view have in common:
// the unsent text, borrowing the field for an edit, and telling about typing.

import {useEffect, useRef, useState} from 'react';
import {parseMessageContent} from '@shared/messageText';
import type {Message} from '@shared/types';
import type {ThemeColors} from '../theme/theme';

/** What the text is for, besides a new message. */
export interface ComposeTarget {
  kind: 'reply' | 'edit';
  message: Message;
}

export interface ComposerProps {
  colors: ThemeColors;
  peerName: string;
  target: ComposeTarget | null;
  onCancelTarget: () => void;
  /** Unsent text, which outlives the field while the chat is locked. */
  draftRef: React.MutableRefObject<string>;
  /** Called now and then while typing. */
  onTyping: () => void;
  error: string | null;
  /** Send or save; false means it failed and the text must stay. */
  onSubmit: (text: string) => Promise<boolean>;
}

export const MAX_CHARS = 8000;
/** Tell the other person about typing at most this often. */
const TYPING_EVERY_MS = 5000;

export function useComposer({target, draftRef, onTyping, onSubmit}: ComposerProps) {
  const [text, setText] = useState(draftRef.current);
  const [busy, setBusy] = useState(false);
  const typingSentAt = useRef(0);

  const editing = target?.kind === 'edit' ? target.message : null;

  // An edit borrows the field; the draft comes back when it ends.
  const editedId = editing?.id;
  useEffect(() => {
    if (!editing) return;
    setText(parseMessageContent(editing.content).body);
    return () => setText(draftRef.current);
    // Only when another message is edited, not when its ticks change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editedId]);

  /** `quiet` text is no message yet, so the other person is not told. */
  const type = (value: string, quiet = false) => {
    const next = value.slice(0, MAX_CHARS);
    setText(next);
    if (!editing) draftRef.current = next;
    if (!quiet && next.trim() && Date.now() - typingSentAt.current > TYPING_EVERY_MS) {
      typingSentAt.current = Date.now();
      onTyping();
    }
  };

  /** Resolves to true when it is sent or saved. */
  const submit = async (message = text.trim()): Promise<boolean> => {
    if (!message || busy) return false;
    setBusy(true);
    const done = await onSubmit(message);
    setBusy(false);
    if (!done) return false;
    // The next text is news again.
    typingSentAt.current = 0;
    // After an edit the draft returns by itself.
    if (!editing) type('');
    return true;
  };

  return {text, type, busy, editing, submit};
}
