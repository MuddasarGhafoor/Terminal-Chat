// Authentication overlay. Shown when the chord is pressed from terminal mode.
//
// Every install belongs to one person, so it only asks for the password. The
// wording gives nothing away about what is behind it.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../api";
import { useEscape } from "../hooks/useEscape";
import type { LoginResult } from "../types";

interface AuthPromptProps {
  onAuthenticated: (result: LoginResult) => void;
  onCancel: () => void;
}

export function AuthPrompt({ onAuthenticated, onCancel }: AuthPromptProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Seconds left after too many wrong passwords. */
  const [wait, setWait] = useState(0);
  const fieldRef = useRef<HTMLInputElement>(null);

  useEscape(onCancel);

  const checkWait = useCallback(async () => setWait(await api.loginWait().catch(() => 0)), []);

  useEffect(() => {
    void checkWait();
  }, [checkWait]);

  // Ask the backend every second instead of counting here: it has the clock.
  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) {
      setError(null);
      return;
    }
    const timer = window.setInterval(() => void checkWait(), 1000);
    return () => window.clearInterval(timer);
  }, [waiting, checkWait]);

  useEffect(() => {
    if (!busy && !waiting) fieldRef.current?.focus();
  }, [busy, waiting]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || waiting || !password) return;
    setError(null);
    setBusy(true);
    try {
      const result = await api.login(password);
      onAuthenticated(result);
    } catch (err) {
      setPassword("");
      await checkWait();
      setError(errorText(err));
      setBusy(false);
    }
  };

  const clock = `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}`;

  return (
    <div className="auth-overlay" role="dialog" aria-modal="true" aria-label="Authentication">
      <form className="auth-box" onSubmit={submit}>
        <div className="auth-box__header">
          <span className="auth-box__prompt">user@localhost:~$</span> login
        </div>
        <p className="auth-box__notice">Authentication required.</p>

        <label className="auth-field">
          <span className="auth-field__label">Password</span>
          <input
            ref={fieldRef}
            className="auth-field__input"
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy || waiting}
          />
        </label>

        {(waiting || error) && (
          <div className="auth-box__error" role="alert">
            {waiting ? `Too many attempts. Try again in ${clock}.` : error}
          </div>
        )}

        <div className="auth-box__actions">
          <button type="button" className="auth-btn auth-btn--ghost" onClick={onCancel} disabled={busy}>
            Cancel (Esc)
          </button>
          <button type="submit" className="auth-btn auth-btn--primary" disabled={busy || waiting}>
            {busy ? "Verifying…" : "Authenticate"}
          </button>
        </div>
      </form>
    </div>
  );
}
