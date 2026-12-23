// Authentication overlay. Shown when the chord is pressed from terminal mode.
//
// TerminalChat has exactly two permanent, pre-provisioned users, so there is no
// registration or first-run setup: the login screen always asks for a username
// and password and verifies them against the backend identity (Argon2id). On
// failure it shows a message and lets the user try again — never crashing.

import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { LoginResult } from "../types";

interface AuthPromptProps {
  onAuthenticated: (result: LoginResult) => void;
  onCancel: () => void;
}

export function AuthPrompt({ onAuthenticated, onCancel }: AuthPromptProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstFieldRef.current?.focus();
  }, []);

  // Esc cancels back to the terminal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);

    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setError("Authentication failed.");
      return;
    }

    setBusy(true);
    try {
      const result = await api.login(trimmedUser, password);
      setPassword("");
      onAuthenticated(result);
    } catch (err) {
      // The backend returns a single generic string for all auth failures.
      setError(typeof err === "string" ? err : "Authentication failed.");
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <div className="auth-overlay" role="dialog" aria-modal="true" aria-label="Authentication">
      <form className="auth-box" onSubmit={submit}>
        <div className="auth-box__header">
          <span className="auth-box__prompt">user@terminalchat:~$</span> access --chat
        </div>
        <p className="auth-box__notice">Chat interface requested. Authentication required.</p>

        <label className="auth-field">
          <span className="auth-field__label">Username</span>
          <input
            ref={firstFieldRef}
            className="auth-field__input"
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            disabled={busy}
          />
        </label>

        <label className="auth-field">
          <span className="auth-field__label">Password</span>
          <input
            className="auth-field__input"
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
        </label>

        {error && <div className="auth-box__error">{error}</div>}

        <div className="auth-box__actions">
          <button type="button" className="auth-btn auth-btn--ghost" onClick={onCancel} disabled={busy}>
            Cancel (Esc)
          </button>
          <button type="submit" className="auth-btn auth-btn--primary" disabled={busy}>
            {busy ? "Verifying…" : "Authenticate"}
          </button>
        </div>
      </form>
    </div>
  );
}
