import React, {useState} from 'react';
import {ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {errorText} from '../core/session';
import type {ThemeColors} from '../theme/theme';

interface Props {
  colors: ThemeColors;
  onClose: () => void;
  onConfirm: (password: string) => Promise<void>;
  onDeleted: () => void;
}

export function DeleteChatDialog({colors, onClose, onConfirm, onDeleted}: Props) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!password) {
      setError('Enter your password to confirm.');
      return;
    }
    setBusy(true);
    try {
      await onConfirm(password);
      setPassword('');
      onDeleted();
    } catch (err) {
      setError(errorText(err));
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.overlay, {backgroundColor: colors.overlay}]}>
        <View style={[styles.box, {backgroundColor: colors.bgElevated, borderColor: colors.border}]}>
          <Text style={[styles.title, {color: colors.fg}]}>Delete conversation?</Text>
          <Text style={[styles.body, {color: colors.fgDim}]}>
            This permanently deletes your local copy of the conversation on this device only. The other
            person's history is untouched. Re-enter your password to confirm.
          </Text>

          <TextInput
            style={[styles.input, {backgroundColor: colors.bgPanel, color: colors.fg, borderColor: colors.border}]}
            placeholder="Password"
            placeholderTextColor={colors.fgFaint}
            secureTextEntry
            value={password}
            onChangeText={setPassword}
            editable={!busy}
            autoCapitalize="none"
          />

          {error && <Text style={[styles.error, {color: colors.danger}]}>{error}</Text>}

          <View style={styles.actions}>
            <Pressable style={styles.btn} onPress={onClose} disabled={busy}>
              <Text style={[styles.btnText, {color: colors.fgDim}]}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.btnDanger, {backgroundColor: colors.danger, opacity: busy ? 0.6 : 1}]}
              onPress={submit}
              disabled={busy}>
              {busy ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={[styles.btnText, {color: '#ffffff', fontWeight: '700'}]}>Delete</Text>
              )}
            </Pressable>
          </View>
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
    padding: 24,
  },
  box: {
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
    borderRadius: 14,
    padding: 20,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 10,
  },
  body: {
    fontSize: 13.5,
    lineHeight: 20,
    marginBottom: 16,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  error: {
    fontSize: 13,
    marginTop: 10,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
  },
  btn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  btnDanger: {
    minWidth: 90,
    alignItems: 'center',
  },
  btnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
