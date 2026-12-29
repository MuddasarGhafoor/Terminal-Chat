// The map of a live location, over the whole chat: where the other person is, or what
// they see of you.

import {useEffect, useState} from 'react';
import {Modal, StyleSheet, View} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {clockTime} from '@shared/console';
import {liveText, liveUntil} from '@shared/files';
import type {Clock, Message} from '@shared/types';

import {useOwnPosition, useSharing, watch, type Position} from '../lib/live';
import {usePeerState} from '../lib/transfers';
import {useColors} from '../theme/theme';
import {LiveMap} from './LiveMap';
import {Button, Words} from './ui';

interface Props {
  message: Message;
  peerName: string;
  clock: Clock;
  onOpenLink: (url: string) => void;
  onStop: () => void;
  onClose: () => void;
}

export function LiveDialog({message, peerName, clock, onOpenLink, onStop, onClose}: Props) {
  const colors = useColors();
  const mine = message.direction === 'out';
  const until = liveUntil(message) ?? 0;
  const sharing = useSharing(message.id);
  const own = useOwnPosition();
  const peer = usePeerState();
  const [theirs, setTheirs] = useState<Position | null>(null);
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const over = until <= now;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (mine || over || peer !== 'ready') return;
    return watch(
      message.id,
      position => {
        setTheirs(position);
        setConnected(true);
      },
      () => setConnected(false),
    );
  }, [mine, over, peer, message.id]);

  const position = mine ? own : theirs;
  const live = !over && (mine ? sharing : connected && peer === 'ready');
  const status = (() => {
    if (over) return 'It has ended.';
    if (mine) {
      if (!sharing) return 'Another phone of yours is sharing this.';
      return own ? `${peerName} can see where you are.` : 'Finding your location…';
    }
    if (live && theirs) return `${peerName} was here at ${clockTime(theirs.at, clock)}.`;
    if (peer === 'unconnected') return 'You are offline.';
    if (peer === 'offline' || peer === 'locked') return `${peerName} is not online. The map goes on when you both are.`;
    return `Connecting to ${peerName}…`;
  })();

  return (
    <Modal animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <SafeAreaProvider>
        <SafeAreaView style={[styles.page, {backgroundColor: colors.bgPanel}]}>
          <View style={[styles.head, {borderBottomColor: colors.line}]}>
            <View style={styles.words}>
              <Words style={styles.title}>
                {mine ? 'Your live location' : `Live location of ${peerName}`}, {liveText(until, clock, now)}
              </Words>
              <Words dim>{status}</Words>
            </View>
            <Button label="Close" onPress={onClose} />
          </View>
          <LiveMap position={position} old={!live} onOpenLink={onOpenLink} />
          {mine && !over && (
            <View style={[styles.foot, {borderTopColor: colors.line}]}>
              <Button label="Stop sharing" kind="danger" onPress={onStop} />
            </View>
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: {flex: 1},
  head: {flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, paddingHorizontal: 14, paddingVertical: 10},
  words: {flex: 1},
  title: {fontWeight: '700'},
  foot: {borderTopWidth: 1, padding: 12},
});
