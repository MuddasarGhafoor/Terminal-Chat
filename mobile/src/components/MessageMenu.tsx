// The menu of one message, opened by holding it.

import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {
  Copy,
  Download,
  Eye,
  Map,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Reply,
  Star,
  StarOff,
  Trash2,
  type LucideIcon,
} from 'lucide-react-native';
import {liveUntil} from '@shared/files';
import type {FileAction} from '@shared/fileStatus';
import {parseMessageContent} from '@shared/messageText';
import {QUICK_REACTIONS, type Message} from '@shared/types';

import {useColors} from '../theme/theme';
import {Button, Dialog, Words} from './ui';

interface Props {
  message: Message;
  onClose: () => void;
  /** An empty emoji takes the reaction back. */
  onReact: (emoji: string) => void;
  /** Pick from all emoji. */
  onMoreReactions: () => void;
  onReply: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onPin: () => void;
  onStar: () => void;
  onDelete: () => void;
  /** For a message with a file. */
  onFile: (action: FileAction) => void;
  onLive: () => void;
}

export function MessageMenu(props: Props) {
  const {message, onClose} = props;
  const colors = useColors();
  const {file} = parseMessageContent(message.content);
  const live = liveUntil(message);
  const isText = !file && live === null;
  const mine = message.myReaction;
  // A less common reaction of yours is shown too, so it can be taken back.
  const choices = mine && !QUICK_REACTIONS.includes(mine) ? [...QUICK_REACTIONS, mine] : QUICK_REACTIONS;
  const then = (action: () => void) => () => {
    onClose();
    action();
  };

  const item = (label: string, Icon: LucideIcon, action: () => void, danger = false) => (
    <Pressable
      style={({pressed}) => [styles.item, {borderTopColor: colors.border}, pressed && {backgroundColor: colors.border}]}
      onPress={then(action)}
      accessibilityRole="menuitem">
      <Icon size={18} color={danger ? colors.danger : colors.fgDim} />
      <Words style={[styles.label, danger && {color: colors.danger}]}>{label}</Words>
    </Pressable>
  );

  return (
    <Modal transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={[styles.overlay, {backgroundColor: colors.overlay}]} onPress={onClose}>
        <View
          onStartShouldSetResponder={() => true}
          style={[
            styles.box,
            {backgroundColor: colors.bgElevated, borderColor: colors.line, borderRadius: colors.radius * 1.5},
          ]}>
          {!message.deleted && (
            <View style={styles.reactions}>
              {choices.map(emoji => (
                <Pressable
                  key={emoji}
                  style={[
                    styles.reaction,
                    {borderRadius: colors.radius},
                    emoji === mine && {backgroundColor: colors.border, borderColor: colors.accent},
                  ]}
                  onPress={then(() => props.onReact(emoji === mine ? '' : emoji))}>
                  <Text style={styles.emoji}>{emoji}</Text>
                </Pressable>
              ))}
              <Pressable style={styles.reaction} onPress={then(props.onMoreReactions)} accessibilityLabel="More emoji">
                <Plus size={22} color={colors.fgDim} />
              </Pressable>
            </View>
          )}
          <ScrollView style={styles.items}>
            {!message.deleted && (
              <>
                {item('Reply', Reply, props.onReply)}
                {file && item('Show', Eye, () => props.onFile('show'))}
                {file && message.fileHere && item('Save as', Download, () => props.onFile('save'))}
                {live !== null && live > 0 && item('Show map', Map, props.onLive)}
                {isText && item('Copy', Copy, props.onCopy)}
                {isText && message.direction === 'out' && item('Edit', Pencil, props.onEdit)}
                {message.pinned ? item('Unpin', PinOff, props.onPin) : item('Pin for both', Pin, props.onPin)}
                {message.starred ? item('Remove star', StarOff, props.onStar) : item('Star', Star, props.onStar)}
              </>
            )}
            {item('Delete', Trash2, props.onDelete, true)}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

/** Delete one message: only on this phone, or for both people. */
export function DeleteMessageDialog({message, onDelete, onClose}: {
  message: Message;
  onDelete: (forEveryone: boolean) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      title="Delete message?"
      onClose={onClose}
      buttons={
        <>
          <Button label="Cancel" onPress={onClose} />
          <Button label="Delete for me" kind="danger" onPress={() => onDelete(false)} />
          {message.direction === 'out' && !message.deleted && (
            <Button label="Delete for everyone" kind="danger" onPress={() => onDelete(true)} />
          )}
        </>
      }>
      <Words dim>This cannot be undone.</Words>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  overlay: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24},
  box: {width: '100%', maxWidth: 330, maxHeight: '86%', borderWidth: 1, overflow: 'hidden'},
  reactions: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', padding: 8},
  reaction: {width: 40, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'transparent'},
  emoji: {fontSize: 24},
  items: {flexGrow: 0},
  item: {flexDirection: 'row', alignItems: 'center', gap: 14, borderTopWidth: 1, paddingHorizontal: 18, paddingVertical: 13},
  label: {fontSize: 15},
});
