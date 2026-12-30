// Settings: every file of the chat, how much space they take, and cleaning up.

import {useCallback, useEffect, useMemo, useState} from 'react';
import {clockTime} from '@shared/console';
import {AGES, filesOf, KIND_NAMES, removable, sizeText, spaceUsed, type FileKind} from '@shared/files';
import {formatDateSeparator} from '@shared/format';
import type {Clock, Message} from '@shared/types';

import {api, errorText, on} from '../core/api';
import {Select} from './Select';
import {Button, Group, Note, Row, Words} from './ui';

interface Props {
  peerName: string;
  clock: Clock;
  onShow: (message: Message) => void;
  /** Go to the message in the chat. */
  onJump: (id: string) => void;
}

type Kinds = FileKind | 'all';

const PAGE = 30;
const KINDS = Object.keys(KIND_NAMES) as FileKind[];
const KIND_CHOICES: ReadonlyArray<readonly [Kinds, string]> = [
  ['all', 'All kinds'],
  ...KINDS.map(kind => [kind, KIND_NAMES[kind]] as const),
];
const ORDERS = [
  ['time', 'Newest first'],
  ['size', 'Biggest first'],
] as const;
const countText = (count: number) => (count === 1 ? '1 file' : `${count} files`);

export function SettingsFiles({peerName, clock, onShow, onJump}: Props) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [kind, setKind] = useState<Kinds>('all');
  const [order, setOrder] = useState<'time' | 'size'>('time');
  const [shown, setShown] = useState(PAGE);
  const [cleanKind, setCleanKind] = useState<Kinds>('all');
  const [age, setAge] = useState(30);
  /** What "Remove" is about, until it is confirmed: one file, or the clean-up. */
  const [asking, setAsking] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const load = useCallback(() => api.listFiles().then(setMessages, err => setError(errorText(err))), []);

  // Files can arrive while this page is open.
  useEffect(() => {
    void load();
    const offs = [on.message(() => void load()), on.updated(() => void load())];
    return () => offs.forEach(off => off());
  }, [load]);

  const files = useMemo(() => filesOf(messages ?? []), [messages]);
  const space = useMemo(() => spaceUsed(files), [files]);
  const listed = useMemo(() => {
    const list = kind === 'all' ? files : files.filter(file => file.kind === kind);
    return order === 'size' ? [...list].sort((a, b) => b.size - a.size) : list;
  }, [files, kind, order]);
  const old = useMemo(() => {
    const before = now - age * 86_400_000;
    return files.filter(
      file => removable(file) && (cleanKind === 'all' || file.kind === cleanKind) && (!age || file.message.timestamp <= before),
    );
  }, [files, cleanKind, age, now]);

  const remove = async (ids: string[]) => {
    setAsking(null);
    setError(null);
    try {
      const removed = await api.removeFiles(ids);
      setResult(`${countText(removed)} ${removed === 1 ? 'was' : 'were'} removed from this phone.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const confirm = (what: string, question: string, ids: string[], disabled = false) =>
    asking === what ? (
      <>
        <Words>{question}</Words>
        <Button label="Remove" kind="danger" onPress={() => void remove(ids)} />
        <Button label="Keep" onPress={() => setAsking(null)} />
      </>
    ) : (
      <Button label="Remove" disabled={disabled} onPress={() => setAsking(what)} />
    );

  return (
    <>
      <Note text={result} />
      <Note text={error} bad />
      <Group title="Space on this phone">
        {KINDS.map(name => (
          <Row key={name} label={KIND_NAMES[name]}>
            <Words dim>
              {countText(space[name].count)}, {sizeText(space[name].size)}
            </Words>
          </Row>
        ))}
        <Row label="Together">
          <Words style={{fontWeight: '700'}}>
            {countText(space.all.count)}, {sizeText(space.all.size)}
          </Words>
        </Row>
      </Group>
      <Group title="Clean up">
        <Row
          label="Remove files from this phone"
          hint={`The messages stay. What ${peerName} sent you can be downloaded again as long as ${peerName} still has it. Files that have not reached ${peerName} yet are kept.`}
        />
        <Row label="Which ones" stacked>
          <Select label="Kinds to remove" value={cleanKind} options={KIND_CHOICES} onChange={setCleanKind} />
          <Select label="Age of the files" value={age} options={AGES} onChange={setAge} />
        </Row>
        <Row stacked label={`${countText(old.length)}, ${sizeText(old.reduce((sum, file) => sum + file.size, 0))}`}>
          {confirm('clean', 'Remove them?', old.map(file => file.message.id), !old.length)}
        </Row>
      </Group>
      <Group title="All files">
        <Row label="Show" stacked>
          <Select
            label="Kinds to show"
            value={kind}
            options={KIND_CHOICES}
            onChange={next => {
              setKind(next);
              setShown(PAGE);
            }}
          />
          <Select label="Order" value={order} options={ORDERS} onChange={setOrder} />
        </Row>
        {messages && !listed.length && <Row label="There are no files." />}
        {listed.slice(0, shown).map(file => {
          const {message, name, size, label} = file;
          return (
            <Row
              key={message.id}
              stacked
              label={label ?? name}
              hint={[
                sizeText(size),
                message.direction === 'out' ? 'from you' : `from ${peerName}`,
                `${formatDateSeparator(message.timestamp)} ${clockTime(message.timestamp, clock)}`,
                ...(message.fileHere ? [] : ['not on this phone']),
              ].join(', ')}>
              {asking !== message.id && (
                <>
                  <Button label="Show" onPress={() => onShow(message)} />
                  <Button label="Go to message" onPress={() => onJump(message.id)} />
                </>
              )}
              {removable(file) && confirm(message.id, 'Remove it?', [message.id])}
            </Row>
          );
        })}
        {listed.length > shown && (
          <Row label={`${listed.length - shown} more`}>
            <Button label="Show more" onPress={() => setShown(shown + PAGE)} />
          </Row>
        )}
      </Group>
    </>
  );
}
