// The frame of a dialog: a title, a page that scrolls, and a button to close it.

import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import type {ThemeColors} from '../theme/theme';

interface Props {
  colors: ThemeColors;
  title: string;
  /** Something that must not be interrupted is running. */
  busy?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

export function Dialog({colors, title, busy = false, onClose, children}: Props) {
  return (
    <Modal transparent animationType="fade" onRequestClose={() => !busy && onClose()}>
      <View style={[styles.overlay, {backgroundColor: colors.overlay}]}>
        <View style={[styles.box, {backgroundColor: colors.bgElevated, borderColor: colors.border}]}>
          <Text style={[styles.title, {color: colors.fg}]}>{title}</Text>
          <ScrollView style={styles.page} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          <Pressable
            style={[styles.close, {backgroundColor: colors.accent, opacity: busy ? 0.6 : 1}]}
            onPress={onClose}
            disabled={busy}>
            <Text style={[styles.closeText, {color: colors.accentFg}]}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  box: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '88%',
    borderWidth: 1,
    borderRadius: 14,
    padding: 18,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 12,
  },
  page: {
    flexGrow: 0,
  },
  close: {
    alignSelf: 'flex-end',
    marginTop: 14,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  closeText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
