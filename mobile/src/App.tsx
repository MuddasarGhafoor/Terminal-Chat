// Root component and application state machine, mirroring the desktop App.tsx.
//
// Modes: terminal (idle disguise) -> auth (secret gesture performed) -> chat.
// The terminal is the default screen. A two-finger swipe from top to bottom
// reveals the login (the mobile equivalent of the desktop Ctrl+Shift+Space ×3).
// A successful login opens chat immediately - no splash, onboarding, or loader.

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, StatusBar, StyleSheet, View} from 'react-native';
import {
  PanGestureHandler,
  State,
  type PanGestureHandlerStateChangeEvent,
} from 'react-native-gesture-handler';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';

import {DEFAULT_LOOK, type Look} from '@shared/types';
import {core, type Bootstrap} from './core/session';
import {loadLook, saveLook} from './core/prefs';
import {colorsFor, TERMINAL} from './theme/theme';
import {Terminal} from './components/Terminal';
import {AuthPrompt} from './components/AuthPrompt';
import {Chat} from './components/Chat';

type Mode = 'terminal' | 'auth' | 'chat';

/** Away (or screen off) for longer than this returns to the terminal. */
const LOCK_AFTER_MS = 60_000;

export default function App() {
  const [mode, setMode] = useState<Mode>('terminal');
  const [look, setLook] = useState<Look>(DEFAULT_LOOK);
  const [firstUnreadId, setFirstUnreadId] = useState<string | null>(null);
  const [bootstrap, setBootstrap] = useState<Bootstrap>(() => core.bootstrap());

  // Start the relay, notifications and load the saved look once.
  useEffect(() => {
    let mounted = true;
    setBootstrap(core.bootstrap());
    void (async () => {
      await core.init();
      const saved = await loadLook();
      if (mounted) setLook(saved);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Report presence whenever the mode crosses the chat boundary.
  useEffect(() => {
    if (!bootstrap.configured) return;
    core.setPresence(mode === 'chat' ? 'CHAT_ACTIVE' : 'TERMINAL_OPEN');
  }, [mode, bootstrap.configured]);

  // Text that was not sent yet, kept while the chat is locked.
  const draftRef = useRef('');

  // Follow whether the app is on screen: it decides about read receipts and
  // notifications, and a longer absence locks the chat.
  useEffect(() => {
    let leftAt: number | null = null;
    core.setForeground(AppState.currentState !== 'background');
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        if (leftAt !== null && Date.now() - leftAt > LOCK_AFTER_MS) {
          setMode('terminal');
          core.setPresence('TERMINAL_OPEN');
        }
        leftAt = null;
        core.setForeground(true);
      } else if (state === 'background') {
        leftAt = Date.now();
        core.setForeground(false);
      }
    });
    return () => subscription.remove();
  }, []);

  const reveal = useCallback(() => {
    setMode(current => (current === 'terminal' ? 'auth' : current));
  }, []);

  const onPan = useCallback(
    (event: PanGestureHandlerStateChangeEvent) => {
      if (event.nativeEvent.state !== State.END) return;
      const {translationY, translationX} = event.nativeEvent;
      // Two-finger swipe DOWN (dominant vertical) reveals the login.
      if (translationY > 110 && translationY > Math.abs(translationX)) {
        reveal();
      }
    },
    [reveal],
  );

  const handleLookChange = useCallback((next: Look) => {
    setLook(next);
    void saveLook(next);
  }, []);

  const colors = colorsFor(look);
  const inChat = mode === 'chat' && bootstrap.configured;
  const rootBackground = inChat ? colors.chatBg : TERMINAL.bg;

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar
          barStyle="light-content"
          backgroundColor={inChat ? colors.bgPanel : TERMINAL.bg}
        />
        <SafeAreaView style={[styles.root, {backgroundColor: rootBackground}]} edges={['top', 'bottom']}>
          {inChat ? (
            <Chat
              colors={colors}
              look={look}
              peerName={bootstrap.peerUsername ?? 'peer'}
              firstUnreadId={firstUnreadId}
              draftRef={draftRef}
              onLookChange={handleLookChange}
              onExit={() => setMode('terminal')}
            />
          ) : (
            <PanGestureHandler minPointers={2} maxPointers={2} onHandlerStateChange={onPan}>
              <View style={styles.root}>
                <Terminal configError={bootstrap.configError} active={mode === 'terminal'} />
              </View>
            </PanGestureHandler>
          )}

          {mode === 'auth' && (
            <AuthPrompt
              onAuthenticated={unreadId => {
                setFirstUnreadId(unreadId);
                setMode('chat');
              }}
              onCancel={() => setMode('terminal')}
            />
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
