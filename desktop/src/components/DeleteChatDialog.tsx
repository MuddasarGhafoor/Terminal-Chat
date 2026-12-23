// Password-confirmed deletion of the LOCAL conversation only. The other
// user's history is never touched (deletion happens purely in the local
// encrypted SQLite store).

import { useEffect, useRef, useState } from "react";
import { api } from "../api";

interface DeleteChatDialogProps {
  onDeleted: () => void;
  onClose: () => void;
}

export function DeleteChatDialog({ onDeleted, onClose }: DeleteChatDialogProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteChat(password);
      onDeleted();
    } catch (err) {
      setError(typeof err === "string" ? err : "Authentication failed.");
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Delete chat">
      <form className="modal" onSubmit={confirm}>
        <h2 className="modal__title">Delete local conversation</h2>
        <p className="modal__body">
          This permanently deletes your local copy of every message. It cannot be undone and does
          not affect the other user's history. Confirm with your password.
        </p>
        <input
          ref={inputRef}
          className="modal__input"
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
          autoComplete="off"
        />
        {error && <div className="modal__error">{error}</div>}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn--danger" disabled={busy || !password}>
            {busy ? "Deleting…" : "Delete"}
          </button>
        </div>
      </form>
    </div>
  );
}
