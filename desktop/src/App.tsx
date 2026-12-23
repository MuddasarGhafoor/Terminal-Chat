// Root component and application state machine.
//
// Modes: terminal (idle) -> auth (chord pressed) -> chat.
// Authentication opens the chat interface immediately — there is no loading /
// animation step after a successful sign-in. From chat, the same chord (or the
// terminal button in the top bar) returns instantly to terminal, but the
// underlying session and websocket stay alive so messages keep flowing and
// presence is accurate.

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useToggleShortcut } from "./hooks/useToggleShortcut";
import type { Bootstrap, LoginResult, Theme } from "./types";
import { Terminal } from "./components/Terminal";
import { AuthPrompt } from "./components/AuthPrompt";
import { Chat } from "./components/Chat";

type Mode = "terminal" | "auth" | "chat";

export function App() {
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [mode, setMode] = useState<Mode>("terminal");
  const [session, setSession] = useState<LoginResult | null>(null);
  const [theme, setTheme] = useState<Theme>("dark");

  // Track mode without stale closures inside the shortcut callback.
  const modeRef = useRef<Mode>(mode);
  modeRef.current = mode;

  // Load bootstrap info once.
  useEffect(() => {
    api.getBootstrap().then(setBootstrap).catch(() => {
      setBootstrap({
        configured: false,
        configError: "Failed to contact application backend.",
        shortcutRegistered: false,
        appVersion: "1.0.0",
      });
    });
  }, []);

  // Apply the theme to the document root.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Report presence to the backend whenever the mode crosses the chat boundary.
  useEffect(() => {
    if (!bootstrap?.configured) return;
    const presence = mode === "chat" ? "CHAT_ACTIVE" : "TERMINAL_OPEN";
    void api.setPresence(presence).catch(() => {
      /* backend not ready; presence retried on next transition */
    });
  }, [mode, bootstrap?.configured]);

  // The mode-toggle chord.
  const handleToggle = useCallback(() => {
    const current = modeRef.current;
    if (current === "chat") {
      // Instant return to terminal. No confirmation, no animation.
      setMode("terminal");
    } else if (current === "terminal") {
      // Ask for authentication. If we already authenticated this run, the
      // AuthPrompt still requires the password (gates the transition), but a
      // success reuses the live session.
      setMode("auth");
    }
    // In "auth", the chord is ignored (mid-transition).
  }, []);

  useToggleShortcut(
    Boolean(bootstrap?.configured),
    Boolean(bootstrap?.shortcutRegistered),
    handleToggle
  );

  const handleAuthenticated = useCallback((result: LoginResult) => {
    setSession(result);
    if (result.theme) setTheme(result.theme);
    // Open the chat interface immediately — no post-auth animation/loader.
    setMode("chat");
  }, []);

  const handleAuthCancel = useCallback(() => {
    setMode("terminal");
  }, []);

  // Leave chat and return to the terminal (top-bar terminal button / chord).
  const handleExitToTerminal = useCallback(() => {
    setMode("terminal");
  }, []);

  const handleThemeChange = useCallback((next: Theme) => {
    setTheme(next);
    void api.setSetting("theme", next).catch(() => undefined);
  }, []);

  return (
    <div className="app-root">
      {/* The terminal is always mounted so its resume is instant and its
          feed continuity is preserved when returning from chat. It is simply
          hidden underneath the other modes. */}
      <Terminal
        hidden={mode === "chat"}
        dimmed={mode === "auth"}
        configError={bootstrap && !bootstrap.configured ? bootstrap.configError : null}
        appVersion={bootstrap?.appVersion ?? "1.0.0"}
      />

      {mode === "auth" && (
        <AuthPrompt onAuthenticated={handleAuthenticated} onCancel={handleAuthCancel} />
      )}

      {mode === "chat" && session && (
        <Chat
          session={session}
          theme={theme}
          onThemeChange={handleThemeChange}
          onExit={handleExitToTerminal}
        />
      )}
    </div>
  );
}
