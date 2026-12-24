// Root component and application state machine, mirroring the desktop App.tsx.
//
// There are two screens: the start screen, a console that asks for the password
// after a command, and the chat. Locking goes back to the start screen, while the
// connection stays alive.

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, StatusBar, StyleSheet} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';

import {DEFAULT_LOOK, type Look} from '@shared/types';
import {core, type Bootstrap} from './core/session';
import {loadLook, saveLook} from './core/prefs';
import {colorsFor, TERMINAL} from './theme/theme';
import {StartScreen, type Goal} from './components/StartScreen';
import {Chat} from './components/Chat';

/** Away (or screen off) for longer than this locks the chat. */
const LOCK_AFTER_MS = 60_000;

export default function App() {
  /** Set while the chat is open. */
  const [chat, setChat] = useState<{firstUnreadId: string | null; goal: Goal} | null>(null);
  const [look, setLook] = useState<Look>(DEFAULT_LOOK);
  const [bootstrap, setBootstrap] = useState<Bootstrap>(() => core.bootstrap());
  const chatOpen = chat !== null;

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

  // Report presence whenever the chat opens or closes.
  useEffect(() => {
    if (!bootstrap.configured) return;
    core.setPresence(chatOpen ? 'CHAT_ACTIVE' : 'TERMINAL_OPEN');
  }, [chatOpen, bootstrap.configured]);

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
          setChat(null);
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

  const handleLookChange = useCallback((next: Look) => {
    setLook(next);
    void saveLook(next);
  }, []);

  const colors = colorsFor(look);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor={chat ? colors.bgPanel : TERMINAL.bg} />
      <SafeAreaView
        style={[styles.root, {backgroundColor: chat ? colors.chatBg : TERMINAL.bg}]}
        edges={['top', 'bottom']}>
        {chat ? (
          <Chat
            colors={colors}
            look={look}
            userName={bootstrap.localUsername ?? 'me'}
            peerName={bootstrap.peerUsername ?? 'peer'}
            firstUnreadId={chat.firstUnreadId}
            openSettings={chat.goal === 'settings'}
            draftRef={draftRef}
            onLookChange={handleLookChange}
            onLock={() => setChat(null)}
          />
        ) : (
          <StartScreen
            bootstrap={bootstrap}
            onAuthenticated={(firstUnreadId, goal) => setChat({firstUnreadId, goal})}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
