// One file: the picture, the player, or just its name, and what can be done with it.

import {useState} from 'react';
import {Image, Pressable, ScrollView, StyleSheet, View, useWindowDimensions} from 'react-native';
import {useVideoPlayer, VideoView} from 'expo-video';
import {clockTime} from '@shared/console';
import {fileKind, sizeText} from '@shared/files';
import {actionLabel, type FileAction} from '@shared/fileStatus';
import {formatDateSeparator} from '@shared/format';
import type {FileInfo} from '@shared/messageText';
import type {Clock, Message} from '@shared/types';

import {api, errorText} from '../core/api';
import {useFileUri} from '../lib/fileUri';
import {useFileStatus} from './FileMessage';
import {useScrollBar} from './Scroll';
import {Button, Dialog, Problem, Words} from './ui';
import {VoiceMessage} from './VoiceMessage';

/** The big picture is this much wider than the dialog. */
const ZOOM = 2.5;

/** A tap makes it bigger, and it can be moved around then. */
function Picture({uri, file, onError}: {uri: string; file: FileInfo; onError: () => void}) {
  const {width: screen, height: tall} = useWindowDimensions();
  const [big, setBig] = useState(false);
  const [ratio, setRatio] = useState(file.width && file.height ? file.width / file.height : 1);
  const room = Math.min(screen - 74, 424);
  const width = Math.min(room, tall * 0.55 * ratio) * (big ? ZOOM : 1);
  const picture = (
    <Pressable onPress={() => setBig(!big)} accessibilityLabel={big ? 'Smaller' : 'Bigger'}>
      <Image
        source={{uri}}
        style={{width, height: width / ratio}}
        resizeMode="contain"
        resizeMethod={big ? 'scale' : 'auto'}
        onLoad={({nativeEvent: {source}}) => source.width && source.height && setRatio(source.width / source.height)}
        onError={onError}
      />
    </Pressable>
  );
  const down = useScrollBar();
  const across = useScrollBar({horizontal: true});
  if (!big) return <View style={styles.middle}>{picture}</View>;
  return (
    <View>
      <ScrollView {...down.props} style={{maxHeight: tall * 0.6}} nestedScrollEnabled>
        <ScrollView {...across.props} horizontal nestedScrollEnabled>
          {picture}
        </ScrollView>
      </ScrollView>
      {down.bar}
      {across.bar}
    </View>
  );
}

function Film({uri}: {uri: string}) {
  const player = useVideoPlayer({uri}, video => video.play());
  return <VideoView player={player} style={styles.film} nativeControls contentFit="contain" />;
}

interface Props {
  message: Message;
  file: FileInfo;
  name: string;
  peerName: string;
  clock: Clock;
  onFile: (message: Message, action: FileAction) => void;
  onClose: () => void;
}

export function FileDialog({message, file, name, peerName, clock, onFile, onClose}: Props) {
  const {text, actions} = useFileStatus(message, file, peerName);
  const [broken, setBroken] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kind = broken ? 'file' : file.voice !== undefined ? 'audio' : fileKind(name);
  const here = Boolean(message.fileHere);
  const breaks = () => setBroken(true);
  const uri = useFileUri(message.id, here && (kind === 'picture' || kind === 'video'), breaks);

  const run = (task: Promise<unknown>) => {
    setError(null);
    task.catch((err: unknown) => setError(errorText(err)));
  };
  const save = () => run(api.saveFile(message.id).then(path => path && setSaved(path)));

  return (
    <Dialog
      title={name}
      onClose={onClose}
      buttons={
        <>
          <Button label="Close" onPress={onClose} />
          {actions.map(action => (
            <Button
              key={action}
              label={actionLabel(action, message)}
              kind={action === 'go' ? 'primary' : 'plain'}
              onPress={() => onFile(message, action)}
            />
          ))}
          {here && <Button label="Open" onPress={() => run(api.openFile(message.id))} />}
          {here && <Button label="Save as" kind="primary" onPress={save} />}
        </>
      }>
      <Words dim>
        {sizeText(file.size)}, {message.direction === 'out' ? 'sent by you' : `from ${peerName}`},{' '}
        {formatDateSeparator(message.timestamp)} {clockTime(message.timestamp, clock)}
      </Words>
      <View style={styles.media}>
        {uri && kind === 'picture' && <Picture uri={uri} file={file} onError={breaks} />}
        {uri && kind === 'video' && <Film uri={uri} />}
        {here && kind === 'audio' && (
          <VoiceMessage id={message.id} seconds={file.voice ?? null} here onMissing={() => undefined} onError={breaks} />
        )}
      </View>
      {(text || actions.length > 0) && <Words dim>{text ?? 'This file is not downloaded yet.'}</Words>}
      {saved && <Words>Saved: {saved}</Words>}
      <Problem text={error} />
    </Dialog>
  );
}

const styles = StyleSheet.create({
  media: {marginVertical: 10},
  middle: {alignItems: 'center'},
  film: {width: '100%', aspectRatio: 4 / 3, backgroundColor: '#000000'},
});
