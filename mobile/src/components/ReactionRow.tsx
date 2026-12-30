// The quick reactions and a button for every other emoji: a part of the menu of a
// message, or a bar of its own at the button in the terminal view.

import {Pressable, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {Plus} from 'lucide-react-native';
import {QUICK_REACTIONS, type Message} from '@shared/types';

import {useBack} from '../lib/useBack';
import {useColors} from '../theme/theme';

interface Props {
  message: Message;
  /** An empty emoji takes the reaction back. */
  onReact: (emoji: string) => void;
  /** Pick from all emoji. */
  onMore: () => void;
}

const WIDTH = 40;
const HEIGHT = 42;
const PADDING = 4;

/** A less common reaction of yours is shown too, so it can be taken back. */
const choicesFor = ({myReaction: mine}: Message) =>
  mine && !QUICK_REACTIONS.includes(mine) ? [...QUICK_REACTIONS, mine] : QUICK_REACTIONS;

export function ReactionRow({message, onReact, onMore}: Props) {
  const colors = useColors();
  const mine = message.myReaction;
  return (
    <View style={styles.row}>
      {choicesFor(message).map(emoji => (
        <Pressable
          key={emoji}
          style={[
            styles.reaction,
            {borderRadius: colors.radius},
            emoji === mine && {backgroundColor: colors.border, borderColor: colors.accent},
          ]}
          onPress={() => onReact(emoji === mine ? '' : emoji)}
          accessibilityLabel={emoji === mine ? `Take ${emoji} back` : emoji}>
          <Text style={styles.emoji}>{emoji}</Text>
        </Pressable>
      ))}
      <Pressable style={styles.reaction} onPress={onMore} accessibilityLabel="More emoji">
        <Plus size={22} color={colors.fgDim} />
      </Pressable>
    </View>
  );
}

/** Where a button is, measured from the corner of what the bar is drawn in. */
export interface Spot {
  x: number;
  y: number;
  height: number;
}

/** It is no window of its own, so the keyboard stays. */
export function ReactionBar({at, onClose, onReact, onMore, message}: Props & {at: Spot; onClose: () => void}) {
  const colors = useColors();
  const {width: screen} = useWindowDimensions();
  useBack(true, onClose);
  const width = (choicesFor(message).length + 1) * WIDTH + 2 * PADDING + 2;
  const height = HEIGHT + 2 * PADDING + 2;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close the reactions" />
      <View
        style={[
          styles.bar,
          {
            width,
            left: Math.max(8, Math.min(at.x - width / 2, screen - width - 8)),
            top: at.y > height + 8 ? at.y - height - 4 : at.y + at.height + 4,
            backgroundColor: colors.bgElevated,
            borderColor: colors.line,
            borderRadius: colors.radius,
          },
        ]}>
        <ReactionRow
          message={message}
          onReact={emoji => {
            onClose();
            onReact(emoji);
          }}
          onMore={onMore}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between'},
  reaction: {
    width: WIDTH,
    height: HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  emoji: {fontSize: 24},
  bar: {position: 'absolute', padding: PADDING, borderWidth: 1, elevation: 8},
});
