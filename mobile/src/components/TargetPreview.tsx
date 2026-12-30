// Shows, above what is being typed or recorded, the message that is answered or edited.

import {Pressable, StyleSheet, Text, View} from 'react-native';
import {X} from 'lucide-react-native';
import {messagePreview} from '@shared/files';

import type {ComposeTarget} from '../lib/useComposer';
import {TERMINAL, useColors} from '../theme/theme';

interface Props {
  target: ComposeTarget | null;
  userName: string;
  peerName: string;
  onCancel: () => void;
}

export function TargetPreview({target, userName, peerName, onCancel}: Props) {
  const colors = useColors();
  if (!target) return null;
  const {message, kind} = target;
  const editing = kind === 'edit';
  const mine = message.direction === 'out';
  const text = messagePreview(message.content);

  if (colors.terminal) {
    const font = {fontFamily: colors.font, fontSize: 12 * colors.scale, lineHeight: 18 * colors.scale};
    return (
      <View style={styles.line}>
        <Text style={[font, styles.lineText]} numberOfLines={1}>
          {editing ? 'edit' : `reply to ${mine ? userName : peerName}`}: {text}
        </Text>
        <Pressable onPress={onCancel} hitSlop={12} accessibilityRole="button">
          <Text style={[font, {color: colors.fgDim}]}>[cancel]</Text>
        </Pressable>
      </View>
    );
  }
  const accent = editing || mine ? colors.accent : colors.peer;
  return (
    <View style={[styles.box, {backgroundColor: colors.bgPanel, borderLeftColor: accent}]}>
      <View style={styles.words}>
        <Text style={[styles.name, {color: accent}]}>{editing ? 'Edit message' : mine ? 'You' : peerName}</Text>
        <Text style={{color: colors.fgDim, fontSize: 13}} numberOfLines={1}>
          {text}
        </Text>
      </View>
      <Pressable style={styles.close} onPress={onCancel} hitSlop={8} accessibilityLabel="Cancel">
        <X size={18} color={colors.fgDim} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {flexDirection: 'row', columnGap: 10},
  lineText: {flexShrink: 1, color: TERMINAL.yellow},
  // Its corners follow those of the box it is in.
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    margin: 6,
    marginBottom: 0,
    borderLeftWidth: 4,
    borderRadius: 14,
    paddingVertical: 5,
    paddingLeft: 10,
  },
  words: {flex: 1},
  name: {fontSize: 12.5, fontWeight: '600'},
  close: {width: 38, height: 36, alignItems: 'center', justifyContent: 'center'},
});
