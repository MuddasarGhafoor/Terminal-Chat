// The menu of one message, opened by a long press.

import React, {useState} from 'react';
import {Modal, Pressable, StyleSheet, Text} from 'react-native';
import type {Message} from '@shared/types';
import type {ThemeColors} from '../theme/theme';

interface Props {
  colors: ThemeColors;
  message: Message;
  onClose: () => void;
  onReply: () => void;
  onEdit: () => void;
  onDelete: (forEveryone: boolean) => void;
}

export function MessageMenu({colors, message, onClose, onReply, onEdit, onDelete}: Props) {
  const [deleting, setDeleting] = useState(false);
  const own = message.direction === 'out';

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
          {deleting ? (
            <>
              <Text style={[styles.title, {color: colors.fgDim}]}>
                Delete message? This cannot be undone.
              </Text>
              {item('Delete for me', () => onDelete(false), true)}
              {own && !message.deleted && item('Delete for everyone', () => onDelete(true), true)}
              {item('Cancel', () => undefined)}
            </>
          ) : (
            <>
              {!message.deleted && item('Reply', onReply)}
              {!message.deleted && own && item('Edit', onEdit)}
              <Pressable style={styles.item} onPress={() => setDeleting(true)}>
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
});
