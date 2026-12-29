// The pinned messages, above the chat. Tapping shows the message; with more than one,
// each tap goes on to the next.

import {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {Pin, X} from 'lucide-react-native';
import {messagePreview} from '@shared/files';
import type {Message} from '@shared/types';

import {useColors} from '../theme/theme';

interface Props {
  /** The one that was pinned last comes first. */
  messages: Message[];
  onShow: (id: string) => void;
  onUnpin: (message: Message) => void;
}

export function PinnedBar({messages, onShow, onUnpin}: Props) {
  const colors = useColors();
  const [index, setIndex] = useState(0);
  if (!messages.length) return null;
  const at = index % messages.length;
  const message = messages[at];
  const font = {fontFamily: colors.font, fontSize: 13};
  return (
    <View style={[styles.bar, {backgroundColor: colors.bgPanel, borderBottomColor: colors.line}]}>
      <Pressable
        style={styles.show}
        onPress={() => {
          onShow(message.id);
          setIndex(at + 1);
        }}>
        <Pin size={15} color={colors.accent} />
        <Text style={[font, {color: colors.accent, fontWeight: '600'}]}>
          {messages.length > 1 ? `Pinned ${at + 1} of ${messages.length}` : 'Pinned'}
        </Text>
        <Text style={[font, styles.text, {color: colors.fgDim}]} numberOfLines={1}>
          {messagePreview(message.content)}
        </Text>
      </Pressable>
      <Pressable style={styles.close} onPress={() => onUnpin(message)} hitSlop={6} accessibilityLabel="Unpin">
        <X size={17} color={colors.fgDim} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, paddingRight: 8},
  show: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingVertical: 9},
  text: {flex: 1},
  close: {width: 32, height: 32, alignItems: 'center', justifyContent: 'center'},
});
