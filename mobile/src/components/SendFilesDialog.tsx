// Asks before files are sent, and shows how far they are while they are added.

import {useEffect, useRef, useState} from 'react';
import {Image, Pressable, StyleSheet, View} from 'react-native';
import {X} from 'lucide-react-native';
import {fileKind, MAX_FILE_BYTES, sizeText} from '@shared/files';
import type {Message} from '@shared/types';

import {api, errorText} from '../core/api';
import {forgetPicked, type PickedFile} from '../lib/pick';
import {useColors} from '../theme/theme';
import {Button, Dialog, Problem, Words} from './ui';

interface Props {
  files: PickedFile[];
  peerName: string;
  /** The message they answer. */
  replyTo: string | null;
  onSent: (message: Message) => void;
  onClose: () => void;
}

export function SendFilesDialog({files, peerName, replyTo, onSent, onClose}: Props) {
  const colors = useColors();
  const [left, setLeft] = useState(files);
  /** The file that is being added, and how much of it is. */
  const [adding, setAdding] = useState<{file: PickedFile; part: number} | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);
  const working = useRef(false);
  const tooBig = left.some(file => file.size > MAX_FILE_BYTES);

  // While they are sent, the copies are still needed: then `send` removes them.
  useEffect(() => () => void (working.current || forgetPicked(files)), [files]);

  const cancel = () => {
    cancelled.current = true;
    onClose();
  };

  // When the chat is locked in the middle, the rest is still sent.
  const send = async () => {
    setError(null);
    working.current = true;
    try {
      for (const file of left) {
        setAdding({file, part: 0});
        const message = await api.sendFile(
          file,
          replyTo,
          () => cancelled.current,
          part => setAdding({file, part}),
        );
        if (!message) break;
        onSent(message);
        setLeft(prev => prev.filter(f => f !== file));
      }
      forgetPicked(files);
      if (!cancelled.current) onClose();
    } catch (err) {
      setAdding(null);
      setError(errorText(err));
    } finally {
      working.current = false;
    }
  };

  return (
    <Dialog
      title={`Send ${left.length === 1 ? 'this file' : `${left.length} files`} to ${peerName}?`}
      onClose={cancel}
      buttons={
        <>
          <Button label="Cancel" onPress={cancel} />
          <Button
            label={adding ? 'Adding…' : 'Send'}
            kind="primary"
            onPress={() => void send()}
            disabled={adding !== null || tooBig || !left.length}
          />
        </>
      }>
      {left.map((file, i) => (
        <View key={i} style={[styles.item, {borderTopColor: colors.border}]}>
          {!colors.terminal && fileKind(file.name) === 'picture' && (
            <Image source={{uri: file.uri}} style={[styles.preview, {borderRadius: colors.radius * 0.7}]} />
          )}
          <Words style={styles.name}>
            {colors.terminal && `[${fileKind(file.name)}] `}
            {file.name}
          </Words>
          <Words dim style={file.size > MAX_FILE_BYTES && {color: colors.danger}}>
            {adding?.file === file ? `${Math.floor(adding.part * 100)}%` : sizeText(file.size)}
          </Words>
          {!adding && left.length > 1 && (
            <Pressable
              onPress={() => setLeft(prev => prev.filter(f => f !== file))}
              hitSlop={10}
              accessibilityLabel={`Leave out ${file.name}`}>
              <X size={17} color={colors.fgDim} />
            </Pressable>
          )}
        </View>
      ))}
      <Problem text={tooBig ? 'Files can be up to 2 GB.' : error} />
    </Dialog>
  );
}

const styles = StyleSheet.create({
  item: {flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, paddingVertical: 9},
  preview: {width: 44, height: 44},
  name: {flex: 1},
});
