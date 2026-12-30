// Root component and application state machine, like desktop/src/App.tsx.
//
// There are two screens: the start screen, a console that asks for the password after a
// command, and the chat. Locking goes back to the start screen, while the connection
// stays alive.

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState, StatusBar, StyleSheet, View} from 'react-native';
import {KeyboardAvoidingView, KeyboardProvider} from 'react-native-keyboard-controller';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {currentLook, looksFrom, looksToSave, withLook} from '@shared/looks';
import type {Look} from '@shared/types';

import {Chat} from './components/Chat';
import {StartScreen, type Goal} from './components/StartScreen';
import {api, backendEvents, type Bootstrap, type LoginResult} from './core/api';
import {loadLook, saveLook} from './core/prefs';
import {applyHiding} from './core/screen';
import {clearDemo, endDemo, inDemo} from './lib/demo';
import {endLeftOver} from './lib/live';
import {isPicking} from './lib/outside';
import {startTransfers} from './lib/transfers';
import {Connections} from './lib/webrtc';
import {colorsFor, ColorsContext, TERMINAL} from './theme/theme';

/** Choosing a file can take this long before the chat is locked. */
const PICKING_MINUTES = 10;

export default function App() {
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  /** Set while the chat is open. */
  const [chat, setChat] = useState<{session: LoginResult; goal: Goal} | null>(null);
  const [looks, setLooks] = useState(() => looksFrom({}));
  /** The app is not on screen. */
  const [away, setAway] = useState(false);
  const look = useMemo(() => currentLook(looks), [looks]);
  const colors = useMemo(() => colorsFor(look), [look]);
  const configured = bootstrap?.configured ?? false;
  const reading = chat !== null && !away;

  // Text that was not sent yet, kept while the chat is locked.
  const draftRef = useRef('');

  useEffect(() => {
    if (!inDemo()) clearDemo();
    void Promise.all([api.start(), loadLook()]).then(([, saved]) => {
      setLooks(looksFrom(saved));
      setBootstrap(api.bootstrap());
      void applyHiding();
    });
  }, []);

  const lock = useCallback(() => {
    if (inDemo()) {
      endDemo();
      void loadLook().then(saved => setLooks(looksFrom(saved)));
    }
    setChat(null);
    // The settings may have changed since.
    setBootstrap(api.bootstrap());
    api.chatLocked();
  }, []);
  useEffect(() => backendEvents.lock(lock), [lock]);

  // The other person sees whether the chat is open here.
  useEffect(() => {
    if (configured) api.setPresence(reading ? 'CHAT_ACTIVE' : 'TERMINAL_OPEN');
  }, [reading, configured]);

  // Follow whether the app is on screen: it decides about read receipts and notifications,
  // and a longer absence locks the chat. Until it is back, nothing of the chat is drawn.
  const isOpen = chat !== null;
  useEffect(() => {
    let leftAt: number | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const minutes = api.options().lockAfterMinutes;
      if (!isOpen || leftAt === null || !minutes) return;
      const limit = (isPicking() ? Math.max(minutes, PICKING_MINUTES) : minutes) * 60_000;
      const left = leftAt + limit - Date.now();
      if (left <= 0) lock();
      else timer = setTimeout(check, left);
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active' && state !== 'background') return;
      clearTimeout(timer);
      const isAway = state === 'background';
      if (isAway) leftAt ??= Date.now();
      // The timer may have slept while the app was away.
      check();
      if (!isAway) {
        clearTimeout(timer);
        leftAt = null;
      }
      setAway(isAway);
      api.setForeground(!isAway);
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [isOpen, lock]);

  const handleAuthenticated = useCallback((session: LoginResult, goal: Goal) => {
    setChat({session, goal});
    if (inDemo()) {
      setLooks(looksFrom({}));
      return;
    }
    startTransfers();
    void endLeftOver().catch(() => undefined);
  }, []);

  const handleLookChange = useCallback(
    (next: Look) => {
      const changed = withLook(looks, next);
      setLooks(changed);
      if (!inDemo()) void saveLook(looksToSave(changed));
    },
    [looks],
  );

  const light = chat !== null && look.theme === 'light';
  return (
    <KeyboardProvider>
      <SafeAreaProvider>
        <ColorsContext.Provider value={colors}>
          <StatusBar barStyle={light ? 'dark-content' : 'light-content'} />
          <SafeAreaView style={[styles.fill, {backgroundColor: chat ? colors.bgPanel : TERMINAL.bg}]}>
            <KeyboardAvoidingView style={styles.fill} behavior="padding" automaticOffset>
              {bootstrap && !chat && (
                <StartScreen
                  // A new account starts a new screen.
                  key={bootstrap.username}
                  bootstrap={bootstrap}
                  onAuthenticated={handleAuthenticated}
                  onAccountReady={() => setBootstrap(api.bootstrap())}
                />
              )}
              {chat && (
                <Chat
                  session={chat.session}
                  look={look}
                  openSettings={chat.goal === 'settings'}
                  draftRef={draftRef}
                  onLookChange={handleLookChange}
                  onLock={lock}
                />
              )}
            </KeyboardAvoidingView>
          </SafeAreaView>
          <Connections />
          {away && <View style={[StyleSheet.absoluteFill, {backgroundColor: TERMINAL.bg}]} />}
        </ColorsContext.Provider>
      </SafeAreaProvider>
    </KeyboardProvider>
  );
}

const styles = StyleSheet.create({fill: {flex: 1}});
