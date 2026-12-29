// Records a voice message, in place of the line where text is typed.

import {useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type AudioRecorder,
  type RecordingOptions,
} from 'expo-audio';
import {File} from 'expo-file-system';
import {SendHorizontal, Trash2} from 'lucide-react-native';
import {lengthText} from '@shared/files';
import type {Look} from '@shared/types';

import {errorText, type NewFile} from '../core/api';
import {MessageError} from '../core/errors';
import {dayStamp} from '../lib/time';
import {MAX_SECONDS} from '../lib/voice';
import {TERMINAL, useColors} from '../theme/theme';
import {LineStart} from './LineStart';

/** Clear for speech, and about 360 KB for each minute. */
const FORMAT: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 44_100,
  numberOfChannels: 1,
  bitRate: 48_000,
  android: {outputFormat: 'mpeg4', audioEncoder: 'aac'},
  ios: {outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM},
  web: {},
};

const two = (n: number) => String(n).padStart(2, '0');
const nameAt = (at: Date) => `Voice message ${dayStamp(at)} ${two(at.getHours())}.${two(at.getMinutes())}.m4a`;

/** Nothing that was recorded stays behind in a file that can be read. */
function forget(uri: string | null | undefined): void {
  try {
    if (uri) new File(uri).delete();
  } catch {
    // It is in the cache of the app, which Android empties.
  }
}

interface Props {
  userName: string;
  look: Look;
  /** Sends the recording; rejects when that failed. */
  onSend: (file: NewFile) => Promise<void>;
  onClose: () => void;
}

export function Recorder({userName, look, onSend, onClose}: Props) {
  const colors = useColors();
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What was recorded, when sending it did not work. */
  const [kept, setKept] = useState<NewFile | null>(null);
  const running = useRef<AudioRecorder | null>(null);
  const file = useRef<string | null>(null);

  // The microphone is let go whatever ends this, also locking the chat. This has to be
  // above the recorder, which is gone right afterwards.
  useEffect(
    () => () => {
      const uri = running.current?.uri ?? file.current;
      const stopped = running.current?.stop();
      running.current = null;
      if (stopped) void stopped.then(() => forget(uri), () => forget(uri));
      else forget(uri);
    },
    [],
  );
  const recorder = useAudioRecorder(FORMAT);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const {granted, canAskAgain} = await requestRecordingPermissionsAsync();
      if (!granted) {
        throw new MessageError(
          canAskAgain
            ? 'The app may not use the microphone.'
            : 'The app may not use the microphone. Allow it in the settings of your phone, under Apps, TerminalChat, Permissions.',
        );
      }
      await setAudioModeAsync({allowsRecording: true, playsInSilentMode: true});
      if (!alive) return;
      await recorder.prepareToRecordAsync();
      if (!alive) return;
      recorder.record();
      running.current = recorder;
      setStartedAt(Date.now());
    })().catch(err => {
      if (!alive) return;
      setError(err instanceof MessageError ? err.message : 'The microphone could not be used. Another app may be using it.');
    });
    return () => {
      alive = false;
    };
  }, [recorder]);

  const send = async () => {
    if (busy || (startedAt === null && !kept)) return;
    setBusy(true);
    setError(null);
    try {
      let ready = kept;
      if (!ready) {
        await recorder.stop();
        running.current = null;
        file.current = recorder.uri;
        if (!recorder.uri) throw new MessageError('Nothing was recorded.');
        const length = Math.max(1, Math.round((Date.now() - startedAt!) / 1000));
        ready = {uri: recorder.uri, name: nameAt(new Date(startedAt!)), voice: length};
        setKept(ready);
        setStartedAt(null);
      }
      await onSend(ready);
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => {
      const now = (Date.now() - startedAt) / 1000;
      setSeconds(now);
      if (now >= MAX_SECONDS) void sendRef.current();
    }, 250);
    return () => clearInterval(timer);
  }, [startedAt]);

  const canSend = !busy && (startedAt !== null || kept !== null);
  const length = lengthText(kept?.voice ?? Math.floor(seconds));
  const status = busy ? 'Sending…' : startedAt !== null || kept ? length : error ? '' : 'Starting…';

  if (colors.terminal) {
    const font = {color: colors.fg, fontFamily: colors.font, fontSize: 13.5 * colors.scale, lineHeight: 20 * colors.scale};
    const word = (label: string, run: () => void) => (
      <Pressable onPress={run} hitSlop={10} accessibilityRole="button">
        <Text style={[font, {color: colors.fgDim}]}>[{label}]</Text>
      </Pressable>
    );
    return (
      <View style={styles.line}>
        {error && <Text style={[font, {color: colors.danger}]}>{error}</Text>}
        <View style={styles.words}>
          <Text style={font}>
            <LineStart name={userName} mine look={look} />
            {startedAt !== null && <Text style={{color: TERMINAL.red}}>[recording] </Text>}
            {status}
          </Text>
          {canSend && word('send', () => void send())}
          {word(canSend || !error ? 'cancel' : 'close', onClose)}
        </View>
      </View>
    );
  }

  return (
    <View style={{backgroundColor: colors.bgPanel, borderTopWidth: 1, borderTopColor: colors.border}}>
      {error && <Text style={[styles.error, {color: colors.danger}]}>{error}</Text>}
      <View style={styles.row}>
        <Pressable style={styles.button} onPress={onClose} accessibilityLabel="Cancel">
          <Trash2 size={21} color={colors.fgDim} />
        </Pressable>
        <View style={styles.status}>
          {startedAt !== null && <View style={[styles.dot, {backgroundColor: colors.danger}]} />}
          <Text style={{color: colors.fg, fontSize: 15.5}}>{status}</Text>
        </View>
        <Pressable
          style={[styles.send, {backgroundColor: colors.accent, opacity: canSend ? 1 : 0.5}]}
          onPress={() => void send()}
          disabled={!canSend}
          accessibilityLabel="Send voice message">
          <SendHorizontal size={20} color={colors.accentFg} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {paddingHorizontal: 12, paddingBottom: 24},
  words: {flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6},
  row: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, gap: 8},
  button: {width: 40, height: 40, alignItems: 'center', justifyContent: 'center'},
  status: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9},
  dot: {width: 10, height: 10, borderRadius: 5},
  send: {width: 44, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center'},
  error: {fontSize: 13, marginHorizontal: 12, marginTop: 8},
});
