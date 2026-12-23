import React, {useState} from 'react';
import {ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {core} from '../core/session';
import {TERMINAL, FONT_MONO} from '../theme/theme';

interface Props {
  initialUsername: string;
  onAuthenticated: () => void;
  onCancel: () => void;
}

// The login overlay always asks for a username + password (there are two
// permanent, pre-provisioned users — no sign-up or setup). It is revealed only
// after the secret two-finger gesture.
export function AuthPrompt({initialUsername, onAuthenticated, onCancel}: Props) {
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!username.trim() || !password) {
      setError('Authentication failed.');
      return;
    }
    setBusy(true);
    try {
      await core.login(username.trim(), password);
      setPassword('');
      onAuthenticated();
    } catch {
      setError('Authentication failed.');
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <Modal transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <View style={styles.box}>
          <Text style={styles.header}>
            <Text style={styles.prompt}>user@terminalchat:~$</Text> access --chat
          </Text>
          <Text style={styles.notice}>Chat interface requested. Authentication required.</Text>

          <Text style={styles.label}>USERNAME</Text>
          <TextInput
            style={styles.input}
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            placeholder="username"
            placeholderTextColor={TERMINAL.muted}
          />

          <Text style={styles.label}>PASSWORD</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            editable={!busy}
            placeholder="password"
            placeholderTextColor={TERMINAL.muted}
            onSubmitEditing={submit}
          />

          {error && <Text style={styles.error}>{error}</Text>}

          <View style={styles.actions}>
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={onCancel} disabled={busy}>
              <Text style={styles.btnGhostText}>Cancel</Text>
            </Pressable>
            <Pressable style={[styles.btn, styles.btnPrimary, busy && styles.btnDisabled]} onPress={submit} disabled={busy}>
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
