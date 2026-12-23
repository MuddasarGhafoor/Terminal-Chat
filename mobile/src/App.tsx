// Root component and application state machine, mirroring the desktop App.tsx.
//
// Modes: terminal (idle disguise) -> auth (secret gesture performed) -> chat.
// The terminal is the default screen. A two-finger swipe from top to bottom
// reveals the login (the mobile equivalent of the desktop Ctrl+Shift+Space ×3).
// A successful login opens chat immediately — no splash, onboarding, or loader.

import React, {useCallback, useEffect, useState} from 'react';
import {StatusBar, StyleSheet, View} from 'react-native';
import {
  PanGestureHandler,
  State,
  type PanGestureHandlerStateChangeEvent,
} from 'react-native-gesture-handler';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';

import type {Theme} from '@shared/types';
import {core, type Bootstrap} from './core/session';
import {loadTheme, saveTheme} from './core/prefs';
import {colorsFor, TERMINAL} from './theme/theme';
import {Terminal} from './components/Terminal';
import {AuthPrompt} from './components/AuthPrompt';
import {Chat} from './components/Chat';

type Mode = 'terminal' | 'auth' | 'chat';

export default function App() {
  const [mode, setMode] = useState<Mode>('terminal');
  const [theme, setTheme] = useState<Theme>('dark');
  const [bootstrap, setBootstrap] = useState<Bootstrap>(() => core.bootstrap());

  // Start the relay, notifications and load the persisted theme once.
  useEffect(() => {
    let mounted = true;
    setBootstrap(core.bootstrap());
    void (async () => {
      await core.init();
      const savedTheme = await loadTheme();
      if (mounted) {
        setTheme(savedTheme);
      }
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

  const handleToggleTheme = useCallback(() => {
    setTheme(prev => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      void saveTheme(next);
      return next;
    });
  }, []);

  const colors = colorsFor(theme);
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
              theme={theme}
              peerName={bootstrap.peerUsername ?? 'peer'}
              onToggleTheme={handleToggleTheme}
              onExit={() => setMode('terminal')}
            />
          ) : (
            <PanGestureHandler minPointers={2} maxPointers={2} onHandlerStateChange={onPan}>
              <View style={styles.root}>
                <Terminal configError={bootstrap.configError} />
              </View>
            </PanGestureHandler>
          )}

          {mode === 'auth' && (
            <AuthPrompt
              initialUsername={bootstrap.localUsername ?? ''}
              onAuthenticated={() => setMode('chat')}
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
