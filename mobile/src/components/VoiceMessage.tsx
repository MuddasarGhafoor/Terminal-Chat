// A voice message: a button that plays it, and how far it is. In the terminal view it
// is a word that plays when it is tapped. Other sounds look the same.

import {Pressable, StyleSheet, Text, View} from 'react-native';
import {Pause, Play} from 'lucide-react-native';
import {lengthText} from '@shared/files';

import {togglePlaying, usePlaying} from '../lib/voice';
import {useColors} from '../theme/theme';

interface Props {
  id: string;
  /** How long it is; null when only the file knows. */
  seconds: number | null;
  /** It is on this phone. */
  here: boolean;
  /** A word in a line of text. */
  inline?: boolean;
  /** It is not here yet: fetch it, or show why not. */
  onMissing: () => void;
  onError: () => void;
}

export function VoiceMessage({id, seconds, here, inline = false, onMissing, onError}: Props) {
  const colors = useColors();
  const playing = usePlaying(id);
  const active = playing !== null && !playing.paused;
  const press = () => (here ? void togglePlaying(id, onError) : onMissing());
  const whole = seconds ?? playing?.length ?? 0;
  const length = playing
    ? `${lengthText(Math.floor(playing.at))} / ${lengthText(whole)}`
    : seconds === null
      ? ''
      : lengthText(seconds);

  if (inline) {
    return (
      <Text onPress={press} accessibilityRole="button" accessibilityLabel={active ? 'Pause voice message' : 'Play voice message'}>
        [voice] <Text style={{color: colors.tickRead, textDecorationLine: 'underline'}}>{length}</Text>
        {active && <Text style={{color: colors.accent}}> playing</Text>}
      </Text>
    );
  }
  const Icon = active ? Pause : Play;
  return (
    <View style={styles.row}>
      <Pressable
        style={[styles.play, {backgroundColor: colors.accent, opacity: here ? 1 : 0.5}]}
        onPress={press}
        accessibilityLabel={active ? 'Pause' : 'Play'}>
        <Icon size={18} color={colors.accentFg} fill={colors.accentFg} />
      </Pressable>
      <View style={[styles.bar, {backgroundColor: colors.line}]}>
        <View
          style={{
            height: 4,
            backgroundColor: colors.accent,
            width: `${playing ? Math.min(100, (playing.at / Math.max(1, whole)) * 100) : 0}%`,
          }}
        />
      </View>
      <Text style={{color: colors.fgDim, fontSize: 12.5, fontFamily: colors.font}}>{length}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 210, paddingVertical: 4},
  play: {width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center'},
  bar: {flex: 1, height: 4, overflow: 'hidden'},
});
