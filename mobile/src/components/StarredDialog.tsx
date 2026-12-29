// The messages with a star, the newest first.

import {useEffect, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {StarOff} from 'lucide-react-native';
import {clockTime} from '@shared/console';
import {messagePreview} from '@shared/files';
import {formatDateSeparator} from '@shared/format';
import type {Clock, Message} from '@shared/types';

import {api, errorText} from '../core/api';
import {useColors} from '../theme/theme';
import {Button, Dialog, Problem, Words} from './ui';

interface Props {
  peerName: string;
  clock: Clock;
  onShow: (id: string) => void;
  onUnstar: (message: Message) => Promise<void>;
  onClose: () => void;
}

export function StarredDialog({peerName, clock, onShow, onUnstar, onClose}: Props) {
  const colors = useColors();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listStarred().then(setMessages, err => setError(errorText(err)));
  }, []);

  return (
    <Dialog title="Starred messages" onClose={onClose} buttons={<Button label="Close" kind="primary" onPress={onClose} />}>
      {messages?.length === 0 && (
        <Words dim>Nothing here yet. Hold a message to star it. Only you can see your stars.</Words>
      )}
      {messages?.map(message => (
        <View key={message.id} style={[styles.item, {borderTopColor: colors.line}]}>
          <Pressable style={styles.show} onPress={() => onShow(message.id)}>
            <Words style={{color: message.direction === 'out' ? colors.accent : colors.peer, fontSize: 12.5}}>
              {message.direction === 'out' ? 'You' : peerName}
              <Words dim style={{fontSize: 12.5}}>
                {'  '}
                {formatDateSeparator(message.timestamp)}, {clockTime(message.timestamp, clock)}
              </Words>
            </Words>
            <Words numberOfLines={3}>{messagePreview(message.content, 200)}</Words>
          </Pressable>
          <Pressable
            style={styles.unstar}
            onPress={() =>
              void onUnstar(message).then(() => setMessages(prev => prev && prev.filter(m => m.id !== message.id)))
            }
            accessibilityLabel="Remove star">
            <StarOff size={18} color={colors.fgDim} />
          </Pressable>
        </View>
      ))}
      <Problem text={error} />
    </Dialog>
  );
}

const styles = StyleSheet.create({
  item: {flexDirection: 'row', alignItems: 'center', borderTopWidth: 1},
  show: {flex: 1, paddingVertical: 10, gap: 2},
  unstar: {width: 38, height: 38, alignItems: 'center', justifyContent: 'center'},
});
