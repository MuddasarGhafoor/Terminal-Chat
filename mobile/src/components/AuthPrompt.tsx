import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {core, errorText} from '../core/session';
import {TERMINAL, FONT_MONO} from '../theme/theme';

interface Props {
  onAuthenticated: (firstUnreadId: string | null) => void;
  onCancel: () => void;
}

// The login overlay, revealed only after the secret two-finger gesture. Every
// install belongs to one person, so it only asks for the password.
export function AuthPrompt({onAuthenticated, onCancel}: Props) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Seconds left after too many wrong passwords. */
  const [wait, setWait] = useState(0);

  const checkWait = useCallback(async () => setWait(await core.loginWait()), []);

  useEffect(() => {
    void checkWait();
  }, [checkWait]);

  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) {
      setError(null);
      return;
    }
    const timer = setInterval(() => void checkWait(), 1000);
    return () => clearInterval(timer);
  }, [waiting, checkWait]);

  const submit = async () => {
    if (busy || waiting || !password) return;
    setError(null);
    setBusy(true);
    try {
      const {firstUnreadId} = await core.login(password);
      setPassword('');
      onAuthenticated(firstUnreadId);
    } catch (err) {
      setPassword('');
      await checkWait();
      setError(errorText(err));
      setBusy(false);
    }
  };

  const clock = `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}`;

  return (
    <Modal transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <View style={styles.box}>
          <Text style={styles.header}>
            <Text style={styles.prompt}>user@localhost:~$</Text> login
          </Text>
          <Text style={styles.notice}>Authentication required.</Text>

          <Text style={styles.label}>PASSWORD</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoFocus
            editable={!busy && !waiting}
            placeholder="password"
            placeholderTextColor={TERMINAL.muted}
            onSubmitEditing={submit}
          />

          {(waiting || error) && (
            <Text style={styles.error}>
              {waiting ? `Too many attempts. Try again in ${clock}.` : error}
            </Text>
          )}

          <View style={styles.actions}>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={onCancel} disabled={busy}>
              <Text style={styles.btnGhostText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.btnPrimary, (busy || waiting) && styles.btnDisabled]}
              onPress={submit}
              disabled={busy || waiting}>
              {busy ? (
                <ActivityIndicator color="#05210c" size="small" />
              ) : (
                <Text style={styles.btnPrimaryText}>Authenticate</Text>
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
    backgroundColor: 'rgba(3, 6, 10, 0.72)',
  },
  box: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: TERMINAL.bg,
    borderColor: '#223040',
    borderWidth: 1,
    borderRadius: 12,
    padding: 22,
  },
  header: {
    color: TERMINAL.muted,
    fontSize: 13,
    fontFamily: FONT_MONO,
    marginBottom: 14,
  },
  prompt: {
    color: TERMINAL.prompt,
  },
  notice: {
    color: TERMINAL.cyan,
    fontSize: 13.5,
    fontFamily: FONT_MONO,
    marginBottom: 18,
  },
  label: {
    color: TERMINAL.muted,
    fontSize: 12,
    fontFamily: FONT_MONO,
    letterSpacing: 1,
    marginBottom: 6,
    marginTop: 6,
  },
  input: {
    backgroundColor: '#0a0e13',
    borderColor: '#2a3a4a',
    borderWidth: 1,
    borderRadius: 7,
    color: TERMINAL.fg,
    fontFamily: FONT_MONO,
    fontSize: 15,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 6,
  },
  error: {
    color: TERMINAL.red,
    fontSize: 13,
    fontFamily: FONT_MONO,
    marginTop: 8,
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
    borderRadius: 7,
    minWidth: 110,
    alignItems: 'center',
  },
  btnGhost: {
    borderColor: '#2a3a4a',
    borderWidth: 1,
  },
  btnGhostText: {
    color: TERMINAL.muted,
    fontFamily: FONT_MONO,
    fontSize: 13,
  },
  btnPrimary: {
    backgroundColor: TERMINAL.green,
  },
  btnPrimaryText: {
    color: '#05210c',
    fontWeight: '700',
    fontFamily: FONT_MONO,
    fontSize: 13,
  },
  btnDisabled: {
    opacity: 0.6,
  },
});
