// The file of a message, like desktop/src/components/FileMessage.tsx. The terminal view
// shows a line of text that opens the file when it is tapped; the other views show
// pictures right in the chat.

import React, {useEffect, useState} from 'react';
import {Image, Pressable, StyleSheet, Text, View, type ViewStyle} from 'react-native';
import {ArrowDownToLine, File, FileText, Image as ImageIcon, MapPin, Music, Play, Video, type LucideIcon} from 'lucide-react-native';
import {fileEnding, fileKind, liveText, sizeText, type FileKind} from '@shared/files';
import {actionLabel, fileStatus, type FileAction, type FileStatus} from '@shared/fileStatus';
import type {FileInfo} from '@shared/messageText';
import type {Clock, Message} from '@shared/types';

import {useFileUri} from '../lib/fileUri';
import {useActivity, useMoving, usePeerState} from '../lib/transfers';
import {TERMINAL, useColors} from '../theme/theme';
import {VoiceMessage} from './VoiceMessage';

const ICONS: Record<FileKind, LucideIcon> = {picture: ImageIcon, video: Video, audio: Music, file: File};

export const useFileStatus = (message: Message, file: FileInfo, peerName: string): FileStatus =>
  fileStatus(
    message,
    file,
    {activity: useActivity(message.id), peerState: usePeerState(), moving: useMoving()},
    peerName,
    'phone',
  );

interface Props {
  message: Message;
  file: FileInfo;
  name: string;
  /** The name with marked search matches. */
  label: React.ReactNode;
  peerName: string;
  /** What the line of the terminal view begins with. */
  start: React.ReactNode;
  onFile: (message: Message, action: FileAction) => void;
}

/** Wide and high pictures get a size that fits the chat. */
function frame({width, height}: FileInfo): ViewStyle {
  const ratio = width && height ? Math.min(3, Math.max(0.5, width / height)) : 4 / 3;
  return {width: Math.round(Math.min(250, 300 * ratio)), aspectRatio: ratio};
}

/** The buttons of a file, in brackets in the terminal view. */
function Buttons({message, actions, onFile}: Pick<Props, 'message' | 'onFile'> & {actions: readonly FileAction[]}) {
  const colors = useColors();
  const {terminal, font, scale} = colors;
  return (
    <View style={styles.buttons}>
      {actions.map(action => {
        const word = actionLabel(action, message);
        return (
          <Pressable key={action} onPress={() => onFile(message, action)} hitSlop={9} accessibilityRole="button">
            <Text
              style={{
                color: terminal ? colors.fgDim : colors.tickRead,
                fontFamily: font,
                fontSize: 13 * scale,
                lineHeight: 20 * scale,
                fontWeight: terminal ? 'normal' : '600',
              }}>
              {terminal ? `[${word.toLowerCase()}]` : word}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function FileMessage({message, file, name, label, peerName, start, onFile}: Props) {
  const colors = useColors();
  const {terminal, scale} = colors;
  const {text, actions, part} = useFileStatus(message, file, peerName);
  // A file can call itself a picture and be something else.
  const [broken, setBroken] = useState(false);
  const kind = broken ? 'file' : fileKind(name);
  const Icon = ['pdf', 'txt'].includes(fileEnding(name)) ? FileText : ICONS[kind];
  const run = (action: FileAction) => () => onFile(message, action);
  const here = Boolean(message.fileHere);
  const fetchable = !here && actions.includes('go');
  const isVoice = file.voice !== undefined && !broken;
  const uri = useFileUri(message.id, here && !terminal && !isVoice && kind === 'picture', () => setBroken(true));
  const dim = {color: colors.fgDim, fontFamily: colors.font, fontSize: 13 * scale, lineHeight: 19 * scale};

  const voice = isVoice && (
    <VoiceMessage
      id={message.id}
      seconds={file.voice!}
      here={here}
      inline={terminal}
      onMissing={run(fetchable ? 'go' : 'show')}
      onError={() => setBroken(true)}
    />
  );

  if (terminal) {
    const line = {color: colors.fg, fontFamily: colors.font, fontSize: 13.5 * scale, lineHeight: 20 * scale};
    return (
      <View>
        <Text style={line}>
          {start}
          {voice || (
            <>
              <Text onPress={run('show')} accessibilityRole="button">
                [{kind}] <Text style={{color: colors.tickRead, textDecorationLine: 'underline'}}>{label}</Text>
              </Text>{' '}
              <Text style={{color: colors.fgDim}}>{sizeText(file.size)}</Text>
            </>
          )}
        </Text>
        {text && <Text style={[line, {color: TERMINAL.yellow}]}>{text}</Text>}
        {actions.length > 0 && <Buttons message={message} actions={actions} onFile={onFile} />}
      </View>
    );
  }

  const status = text && (
    <View style={styles.status}>
      {part !== null && (
        <View style={[styles.bar, {backgroundColor: colors.line}]}>
          <View style={{height: 4, width: `${part * 100}%`, backgroundColor: colors.accent}} />
        </View>
      )}
      <Text style={dim}>{text}</Text>
      {actions.length > 0 && <Buttons message={message} actions={actions} onFile={onFile} />}
    </View>
  );

  if (voice) {
    return (
      <View>
        {voice}
        {status || (actions.length > 0 && <Buttons message={message} actions={actions} onFile={onFile} />)}
      </View>
    );
  }

  if (kind === 'picture' || kind === 'video') {
    return (
      <View>
        <Pressable
          style={[styles.frame, frame(file), {borderRadius: colors.radius * 0.7}]}
          onPress={run(fetchable ? 'go' : 'show')}
          accessibilityLabel={fetchable ? `Download ${name}` : name}>
          {uri && <Image source={{uri}} style={styles.picture} resizeMode="cover" onError={() => setBroken(true)} />}
          {here && kind === 'video' && (
            <View style={styles.badge}>
              <Play size={22} color="#ffffff" fill="#ffffff" />
            </View>
          )}
          {!here && (
            <View style={[styles.badge, styles.badgeWide]}>
              {fetchable ? <ArrowDownToLine size={18} color="#ffffff" /> : <Icon size={18} color="#ffffff" />}
              <Text style={styles.badgeText}>{sizeText(file.size)}</Text>
            </View>
          )}
        </Pressable>
        {status}
      </View>
    );
  }

  return (
    <View>
      <Pressable style={styles.card} onPress={run(here && kind === 'file' ? 'open' : 'show')} accessibilityLabel={name}>
        <Icon size={26} color={colors.fgDim} />
        <View style={styles.names}>
          <Text style={{color: colors.fg, fontSize: 14.5 * scale, fontWeight: '600'}} numberOfLines={2}>
            {label}
          </Text>
          <Text style={dim}>{[sizeText(file.size), fileEnding(name).toUpperCase()].filter(Boolean).join(' · ')}</Text>
        </View>
      </Pressable>
      {here && kind === 'audio' && (
        <VoiceMessage id={message.id} seconds={null} here onMissing={() => undefined} onError={() => setBroken(true)} />
      )}
      {status}
      {!text && actions.length > 0 && <Buttons message={message} actions={actions} onFile={onFile} />}
      {here && !text && !actions.length && (
        <Buttons message={message} actions={kind === 'file' ? ['open', 'save'] : ['save']} onFile={onFile} />
      )}
    </View>
  );
}

/** Something about a place: a location, or a live one. */
function PlaceCard({title, text, button, onOpen}: {title: string; text?: string | null; button?: string; onOpen?: () => void}) {
  const colors = useColors();
  return (
    <Pressable onPress={onOpen} disabled={!onOpen}>
      <View style={styles.card}>
        <MapPin size={26} color={colors.fgDim} />
        <View style={styles.names}>
          <Text style={{color: colors.fg, fontSize: 14.5 * colors.scale, fontWeight: '600'}}>{title}</Text>
          {text && <Text style={{color: colors.fgDim, fontSize: 13 * colors.scale}}>{text}</Text>}
        </View>
      </View>
      {button && <Text style={[styles.open, {color: colors.tickRead, fontSize: 13 * colors.scale}]}>{button}</Text>}
    </Pressable>
  );
}

function PlaceLine({start, word, text, onOpen}: {start: React.ReactNode; word: string; text: string; onOpen?: () => void}) {
  const colors = useColors();
  return (
    <Text style={{color: colors.fg, fontFamily: colors.font, fontSize: 13.5 * colors.scale, lineHeight: 20 * colors.scale}}>
      {start}
      <Text onPress={onOpen} accessibilityRole={onOpen && 'button'}>
        [{word}] <Text style={onOpen && {color: colors.tickRead, textDecorationLine: 'underline'}}>{text}</Text>
      </Text>
    </Text>
  );
}

/** A location, which opens in a map. */
export function LocationMessage({start, place, onOpen}: {start: React.ReactNode; place: string; onOpen: () => void}) {
  return useColors().terminal ? (
    <PlaceLine start={start} word="location" text={place} onOpen={onOpen} />
  ) : (
    <PlaceCard title="Location" text={place} button="Open map" onOpen={onOpen} />
  );
}

/** Somebody shares where they are, or did. */
export function LiveLocation({
  start,
  until,
  clock,
  onOpen,
}: {
  start: React.ReactNode;
  until: number;
  clock: Clock;
  onOpen: () => void;
}) {
  const {terminal} = useColors();
  // Draw it again when it ends.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const left = until - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), left + 50);
    return () => clearTimeout(timer);
  }, [until]);
  const open = until > now ? onOpen : undefined;
  const text = liveText(until, clock, now);
  return terminal ? (
    <PlaceLine start={start} word="live location" text={text} onOpen={open} />
  ) : (
    <PlaceCard title={`Live location, ${text}`} button={open && 'Show map'} onOpen={open} />
  );
}

const styles = StyleSheet.create({
  buttons: {flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6, marginTop: 4},
  status: {marginTop: 6, gap: 3, maxWidth: 260},
  bar: {height: 4, overflow: 'hidden', marginBottom: 2},
  frame: {alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: 'rgba(0, 0, 0, 0.35)'},
  picture: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0},
  badge: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  badgeWide: {width: 'auto', height: 36, flexDirection: 'row', gap: 8, paddingHorizontal: 14},
  badgeText: {color: '#ffffff', fontSize: 13},
  card: {flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 190, paddingVertical: 2},
  names: {flexShrink: 1},
  open: {fontWeight: '600', marginTop: 6},
});
