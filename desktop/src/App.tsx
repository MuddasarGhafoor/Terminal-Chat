// Root component and application state machine.
//
// Modes: terminal (idle) -> auth (chord pressed) -> chat.
// Authentication opens the chat immediately. From the chat, the chord, the
// terminal button, closing the window or being idle returns to the terminal,
// but the session and websocket stay alive so messages keep flowing.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, on } from "./api";
import { useIdle } from "./hooks/useIdle";
import { usePanicKey } from "./hooks/usePanicKey";
import { useToggleShortcut } from "./hooks/useToggleShortcut";
import {
  DEFAULT_LOOK,
  lookFrom,
  TEXT_SIZES,
  type Bootstrap,
  type LoginResult,
  type Look,
  type PanicKey,
} from "./types";
import { Terminal } from "./components/Terminal";
import { AuthPrompt } from "./components/AuthPrompt";
import { Chat } from "./components/Chat";
import { Setup } from "./components/Setup";

type Mode = "terminal" | "auth" | "chat";

const DEFAULT_AUTO_LOCK_MINUTES = 5;

export function App() {
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [mode, setMode] = useState<Mode>("terminal");
  const [session, setSession] = useState<LoginResult | null>(null);
  const [look, setLook] = useState<Look>(DEFAULT_LOOK);
  const [panicKey, setPanicKey] = useState<PanicKey>("Off");
  const [autoLock, setAutoLock] = useState(DEFAULT_AUTO_LOCK_MINUTES);
  const [showSetup, setShowSetup] = useState(false);

  // Text that was not sent yet, kept while the chat is locked.
  const draftRef = useRef("");

  // Track mode without stale closures inside the shortcut callback.
  const modeRef = useRef<Mode>(mode);
  modeRef.current = mode;

  const loadBootstrap = useCallback(async () => {
    try {
      const info = await api.getBootstrap();
      setBootstrap(info);
      if (info.needsSetup) setShowSetup(true);
    } catch {
      setBootstrap({
        configured: false,
        needsSetup: false,
        configError: "Failed to contact application backend.",
        shortcutRegistered: false,
        appVersion: "1.0.0",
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

  // Report presence to the backend whenever the mode crosses the chat boundary.
  useEffect(() => {
    if (!bootstrap?.configured) return;
    const presence = mode === "chat" ? "CHAT_ACTIVE" : "TERMINAL_OPEN";
    void api.setPresence(presence).catch(() => {
      /* backend not ready; presence retried on next transition */
    });
  }, [mode, bootstrap?.configured]);

  // Instant return to the terminal. No confirmation, no animation.
  const lock = useCallback(() => setMode("terminal"), []);

  useEffect(() => {
    const unlisten = on.lock(lock);
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [lock]);

  useIdle(mode === "chat", autoLock, lock);
  usePanicKey(mode === "chat", panicKey, lock);

  // The mode-toggle chord.
  const handleToggle = useCallback(() => {
    if (modeRef.current === "chat") {
      lock();
      return;
    }
    // Ask for the password, also when the session from earlier is still alive.
    // The window may be hidden in the tray.
    setMode("auth");
    void api.showWindow().catch(() => undefined);
  }, [lock]);

  useToggleShortcut(
    Boolean(bootstrap?.configured) && !showSetup,
    Boolean(bootstrap?.shortcutRegistered),
    handleToggle
  );

  const handleAuthenticated = useCallback((result: LoginResult) => {
    setSession(result);
    setLook(lookFrom(result.theme, result.accent, result.textSize));
    api.getDeviceOptions().then((options) => setPanicKey(options.panicKey), () => undefined);
    api
      .getSetting("auto_lock_minutes")
      .then((value) => {
        const minutes = Number(value ?? DEFAULT_AUTO_LOCK_MINUTES);
        if (Number.isFinite(minutes)) setAutoLock(minutes);
      })
      .catch(() => undefined);
    setMode("chat");
  }, []);

  const handleLookChange = useCallback((next: Look) => {
    setLook(next);
    const saved = { theme: next.theme, accent: next.accent, text_size: next.textSize };
    for (const [key, value] of Object.entries(saved)) {
      void api.setSetting(key, value).catch(() => undefined);
    }
  }, []);

  const handleAutoLockChange = useCallback((minutes: number) => {
    setAutoLock(minutes);
    void api.setSetting("auto_lock_minutes", String(minutes)).catch(() => undefined);
  }, []);

  const configError =
    bootstrap && !bootstrap.configured && !bootstrap.needsSetup ? bootstrap.configError : null;

  return (
    <div className="app-root">
      {/* The terminal is always mounted so its resume is instant and its
          feed continuity is preserved when returning from chat. It is simply
          hidden underneath the other modes. */}
      <Terminal
        hidden={mode === "chat"}
        dimmed={mode === "auth" || showSetup}
        active={mode === "terminal" && !showSetup}
        configError={configError}
      />

      {showSetup && <Setup onAccountReady={loadBootstrap} onClose={() => setShowSetup(false)} />}

      {mode === "auth" && <AuthPrompt onAuthenticated={handleAuthenticated} onCancel={lock} />}

      {mode === "chat" && session && (
        <Chat
          session={session}
          look={look}
          autoLock={autoLock}
          draftRef={draftRef}
          onLookChange={handleLookChange}
          onAutoLockChange={handleAutoLockChange}
          onPanicKeyChange={setPanicKey}
          onExit={lock}
        />
      )}
    </div>
  );
}
