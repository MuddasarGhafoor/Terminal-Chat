// The menu of one message, opened by a long press.

import React, {useState} from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {QUICK_REACTIONS, type Message} from '@shared/types';
import type {ThemeColors} from '../theme/theme';
import {EmojiPicker} from './EmojiPicker';

export type MenuPage = 'menu' | 'emoji' | 'delete';

interface Props {
  colors: ThemeColors;
  message: Message;
  startPage: MenuPage;
  onClose: () => void;
  /** An empty emoji takes the reaction back. */
  onReact: (emoji: string) => void;
  onPin: () => void;
  onStar: () => void;
  onReply: () => void;
  onEdit: () => void;
  onDelete: (forEveryone: boolean) => void;
}

export function MessageMenu(props: Props) {
  const {colors, message, onClose, onDelete} = props;
  const [page, setPage] = useState<MenuPage>(props.startPage);
  const own = message.direction === 'out';

  const react = (emoji: string) => {
    onClose();
    props.onReact(emoji === message.myReaction ? '' : emoji);
  };

  const item = (label: string, action: () => void, danger = false) => (
    <Pressable
      style={styles.item}
      onPress={() => {
        onClose();
        action();
      }}>
      <Text style={[styles.label, {color: danger ? colors.danger : colors.fg}]}>{label}</Text>
    </Pressable>
  );

  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={[styles.overlay, {backgroundColor: colors.overlay}]} onPress={onClose}>
        <Pressable style={[styles.box, {backgroundColor: colors.bgElevated, borderColor: colors.border}]}>
          {page === 'emoji' && <EmojiPicker colors={colors} onPick={react} />}
          {page === 'delete' && (
            <>
              <Text style={[styles.title, {color: colors.fgDim}]}>
                Delete message? This cannot be undone.
              </Text>
              {item('Delete for me', () => onDelete(false), true)}
              {own && !message.deleted && item('Delete for everyone', () => onDelete(true), true)}
              {item('Cancel', () => undefined)}
            </>
          )}
          {page === 'menu' && (
            <>
              {!message.deleted && (
                <>
                  <View style={styles.reactions}>
                    {QUICK_REACTIONS.map(emoji => (
                      <Pressable
                        key={emoji}
                        style={[styles.reaction, emoji === message.myReaction && {backgroundColor: colors.border}]}
                        onPress={() => react(emoji)}>
                        <Text style={styles.emoji}>{emoji}</Text>
                      </Pressable>
                    ))}
                    <Pressable
                      style={styles.reaction}
                      onPress={() => setPage('emoji')}
                      accessibilityLabel="More emoji">
                      <Text style={[styles.more, {color: colors.fgDim}]}>+</Text>
                    </Pressable>
                  </View>
                  {item('Reply', props.onReply)}
                  {own && item('Edit', props.onEdit)}
                  {item(message.pinned ? 'Unpin' : 'Pin for both', props.onPin)}
                  {item(message.starred ? 'Remove star' : 'Star', props.onStar)}
                </>
              )}
              <Pressable style={styles.item} onPress={() => setPage('delete')}>
                <Text style={[styles.label, {color: colors.danger}]}>Delete</Text>
              </Pressable>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  box: {
    width: '100%',
    maxWidth: 320,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 8,
  },
  title: {
    fontSize: 13.5,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  item: {
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  label: {
    fontSize: 16,
  },
  reactions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  reaction: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  emoji: {
    fontSize: 24,
  },
  more: {
    fontSize: 26,
    lineHeight: 30,
  },
});
