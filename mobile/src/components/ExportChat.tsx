// Settings: save the chat, or a part of it, in a form that anyone can read.

import {useEffect, useMemo, useState} from 'react';
import {View} from 'react-native';
import {
  EXPORT_PARTS,
  EXPORT_SPANS,
  exportChat,
  exportSpan,
  type ExportPart,
  type ExportSpan,
} from '@shared/exportChat';
import {sizeText} from '@shared/files';
import {parseMessageContent} from '@shared/messageText';
import type {Message} from '@shared/types';

import {api, errorText} from '../core/api';
import {Button, CheckBox, Field, Group, Problem, Row, Select, Words} from './ui';

const PAGE = 500;
const DAY = /^\d{4}-\d{1,2}-\d{1,2}$/;

interface Props {
  userName: string;
  peerName: string;
  onBusy: (busy: boolean) => void;
  /** Gets the folder, or null when it was cancelled. */
  onDone: (folder: string | null) => void;
}

/** The whole history, oldest first. */
async function readAll(): Promise<Message[]> {
  const pages: Message[][] = [];
  for (let first: Message | undefined; ; ) {
    const page = await api.listMessages(PAGE, first);
    pages.unshift(page.messages);
    first = page.messages[0];
    if (!page.hasMore || !first) return pages.flat();
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function ExportChat({userName, peerName, onBusy, onDone}: Props) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [parts, setParts] = useState<ExportPart[]>(() => EXPORT_PARTS.map(([part]) => part));
  const [span, setSpan] = useState<ExportSpan>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badDay = span === 'dates' && [from, to].some(day => day && !DAY.test(day));

  useEffect(() => {
    readAll().then(setMessages, err => setError(errorText(err)));
  }, []);

  const result = useMemo(() => {
    if (!messages) return null;
    const byId = new Map(messages.map(m => [m.id, m]));
    const made = exportChat(
      messages,
      {parts, ...exportSpan(span, from, to)},
      {me: userName, peer: peerName},
      id => byId.get(id),
    );
    const size = made.files.reduce((sum, {id}) => sum + (parseMessageContent(byId.get(id)!.content).file?.size ?? 0), 0);
    return {...made, size};
  }, [messages, parts, span, from, to, userName, peerName]);

  const submit = async () => {
    if (busy || !result) return;
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      const folder = await api.exportChat(password, result.text, result.files);
      if (folder) onDone(folder);
      else setBusy(false);
    } catch (err) {
      setError(errorText(err));
      setPassword('');
      setBusy(false);
    } finally {
      onBusy(false);
    }
  };

  return (
    <Group title="Export the chat">
      <Row stacked label="What to export">
        {EXPORT_PARTS.map(([part, label]) => (
          <CheckBox
            key={part}
            label={label}
            checked={parts.includes(part)}
            onChange={add => setParts(add ? [...parts, part] : parts.filter(p => p !== part))}
          />
        ))}
      </Row>
      <Row stacked label="From when">
        <Select label="From when" value={span} options={EXPORT_SPANS} onChange={setSpan} disabled={busy} />
        {span === 'dates' && (
          <View style={{width: '100%'}}>
            <Field placeholder="First day, like 2026-12-01" value={from} onChangeText={setFrom} inputMode="numeric" keyboardType="numbers-and-punctuation" />
            <Field placeholder="Last day, like 2026-12-31" value={to} onChangeText={setTo} inputMode="numeric" keyboardType="numbers-and-punctuation" />
          </View>
        )}
      </Row>
      <View style={{padding: 14}}>
        <Words dim>
          {result
            ? `${plural(result.messages, 'message')}, ${plural(result.files.length, 'file')} (${sizeText(result.size)}). `
            : 'Reading the chat… '}
          You choose the folder. They are <Words style={{fontWeight: '700'}}>not encrypted</Words>: anyone who gets the
          folder can read it. To keep a copy only you can open, save a backup instead.
        </Words>
        <Field secret placeholder="Password" value={password} onChangeText={setPassword} editable={!busy} />
        <Problem text={badDay ? 'Write a day like 2026-12-31.' : error} />
        <View style={{flexDirection: 'row', justifyContent: 'flex-end', gap: 9, marginTop: 16}}>
          <Button label="Cancel" onPress={() => onDone(null)} disabled={busy} />
          <Button
            label={busy ? 'Working…' : 'Export'}
            kind="primary"
            onPress={() => void submit()}
            disabled={busy || !password || !result?.messages || badDay}
          />
        </View>
      </View>
    </Group>
  );
}
