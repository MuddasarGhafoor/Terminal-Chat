// Root component and application state machine.
//
// There are two screens: the start screen, a console that asks for the password
// after a command, and the chat. Locking (the panic key, the lock button, being
// idle, or closing the window) goes back to the start screen, but the session and
// websocket stay alive so messages keep flowing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, backendEvents } from "./api";
import { endDemo, inDemo } from "./demo";
import { useIdle } from "./hooks/useIdle";
import { usePanicKey } from "./hooks/usePanicKey";
import { currentLook, looksFrom, looksToSave, withLook } from "@shared/looks";
import { startTransfers } from "./lib/transfers";
import {
  TEXT_SIZES,
  type Bootstrap,
  type LoginResult,
  type Look,
  type PanicKey,
} from "./types";
import { StartScreen, type Goal } from "./components/StartScreen";
import { Chat } from "./components/Chat";

const DEFAULT_AUTO_LOCK_MINUTES = 5;

export function App() {
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  /** Set while the chat is open. */
  const [chat, setChat] = useState<{ session: LoginResult; goal: Goal } | null>(null);
  const [looks, setLooks] = useState(() => looksFrom({}));
  const look = useMemo(() => currentLook(looks), [looks]);
  /** The look as it is saved, to save only what changes. */
  const savedLook = useRef<Record<string, string>>({});
  const [panicKey, setPanicKey] = useState<PanicKey>("Off");
  const [autoLock, setAutoLock] = useState(DEFAULT_AUTO_LOCK_MINUTES);
  const [decoy, setDecoy] = useState(false);
  const chatOpen = chat !== null;

  // Text that was not sent yet, kept while the chat is locked.
  const draftRef = useRef("");

  const loadBootstrap = useCallback(async () => {
    try {
      const loaded = await api.getBootstrap();
      setDecoy(loaded.decoyTerminal);
      setBootstrap(loaded);
    } catch {
      setBootstrap({
        configured: false,
        needsSetup: false,
        configError: "Failed to contact application backend.",
        username: null,
        appVersion: "1.0.0",
        decoyTerminal: false,
        builtIn: false,
      });
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  // Apply the look to the document root.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = look.theme;
    root.dataset.accent = look.accent;
    root.style.setProperty("--text-scale", String(TEXT_SIZES[look.textSize]));
  }, [look]);

  // Report presence to the backend whenever the chat opens or closes.
  useEffect(() => {
    if (!bootstrap?.configured) return;
    void api.setPresence(chatOpen ? "CHAT_ACTIVE" : "TERMINAL_OPEN").catch(() => {
      /* backend not ready; presence retried on next transition */
    });
  }, [chatOpen, bootstrap?.configured]);

  // No confirmation, no animation.
  const lock = useCallback(() => {
    if (inDemo()) endDemo();
    setChat(null);
  }, []);

  useEffect(() => {
    const unlisten = backendEvents.lock(lock);
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [lock]);

  useIdle(chatOpen, autoLock, lock);
  usePanicKey(chatOpen, panicKey, lock);

  const handleAuthenticated = useCallback((session: LoginResult, goal: Goal) => {
    savedLook.current = session.look;
    setLooks(looksFrom(session.look));
    api.getDeviceOptions().then((options) => setPanicKey(options.panicKey), () => undefined);
    api
      .getSetting("auto_lock_minutes")
      .then((value) => {
        const minutes = Number(value ?? DEFAULT_AUTO_LOCK_MINUTES);
        if (Number.isFinite(minutes)) setAutoLock(minutes);
      })
      .catch(() => undefined);
    setChat({ session, goal });
    if (!inDemo()) startTransfers();
  }, []);

  // A file that is dropped where nothing takes it must not replace the app.
  useEffect(() => {
    const stay = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stay);
    window.addEventListener("drop", stay);
    return () => {
      window.removeEventListener("dragover", stay);
      window.removeEventListener("drop", stay);
    };
  }, []);

  const handleLookChange = useCallback(
    (next: Look) => {
      const changed = withLook(looks, next);
      setLooks(changed);
      const before = savedLook.current;
      savedLook.current = looksToSave(changed);
      for (const [key, value] of Object.entries(savedLook.current)) {
        if (value !== before[key]) void api.setSetting(key, value).catch(() => undefined);
      }
    },
    [looks]
  );

  // The busy terminal is what hides the real chat.
  const handleDecoyChange = useCallback((enabled: boolean) => {
    if (!inDemo()) setDecoy(enabled);
  }, []);

  const handleAutoLockChange = useCallback((minutes: number) => {
    setAutoLock(minutes);
    void api.setSetting("auto_lock_minutes", String(minutes)).catch(() => undefined);
  }, []);

  return (
    <div className="app-root">
      {bootstrap && !chat && (
        <StartScreen
          // A new account starts a new screen.
          key={bootstrap.username}
          bootstrap={bootstrap}
          decoy={decoy}
          onAuthenticated={handleAuthenticated}
          onAccountReady={loadBootstrap}
        />
      )}

      {chat && (
        <Chat
          session={chat.session}
          look={look}
          openSettings={chat.goal === "settings"}
          autoLock={autoLock}
          draftRef={draftRef}
          onLookChange={handleLookChange}
          onAutoLockChange={handleAutoLockChange}
          onPanicKeyChange={setPanicKey}
          onDecoyChange={handleDecoyChange}
          onLock={lock}
        />
      )}
    </div>
  );
}
