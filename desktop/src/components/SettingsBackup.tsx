// Settings: save the chat to an encrypted file, and read one back.

import { useRef, useState } from "react";
import { api, errorText } from "../api";

interface SettingsBackupProps {
  onRestored: () => void;
  onBusy: (busy: boolean) => void;
}

type Backup = { kind: "save" } | { kind: "restore"; content: string; name: string };

export function SettingsBackup({ onRestored, onBusy }: SettingsBackupProps) {
  const [backup, setBackup] = useState<Backup | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ text: string; file: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const start = (next: Backup | null) => {
    setBackup(next);
    setPassword("");
    setError(null);
    setResult(null);
  };

  const pickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) start({ kind: "restore", content: await file.text(), name: file.name });
  };

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backup || busy || !password) return;
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      if (backup.kind === "save") {
        const path = await api.exportBackup(password);
        start(null);
        setResult({ text: `Saved: ${path}`, file: true });
      } else {
        const added = await api.importBackup(backup.content, password);
        start(null);
        setResult({
          text: added === 1 ? "1 message was added." : `${added} messages were added.`,
          file: false,
        });
        onRestored();
      }
    } catch (err) {
      setError(errorText(err));
      setPassword("");
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };

  return (
    <form className="settings__form" onSubmit={run}>
      <input ref={fileRef} type="file" accept=".json" hidden onChange={(e) => void pickFile(e)} />
      {backup ? (
        <>
          <p className="modal__body">
            {backup.kind === "save"
              ? "Enter your password. The same password opens the backup."
              : `Enter the password that was used to save ${backup.name}. Messages you already have stay as they are.`}
          </p>
          <input
            className="modal__input"
            type="password"
            placeholder="Password"
            autoFocus
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
          <div className="modal__row">
            <button type="button" className="btn btn--ghost" onClick={() => start(null)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary" disabled={busy || !password}>
              {busy ? "Working…" : backup.kind === "save" ? "Save" : "Restore"}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="modal__body">
            A backup is one encrypted file with the whole chat. It opens only with the password you have when you
            save it.
          </p>
          <div className="modal__row">
            <button type="button" className="btn btn--ghost" onClick={() => start({ kind: "save" })}>
              Save a backup
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => fileRef.current?.click()}>
              Restore a backup
            </button>
          </div>
        </>
      )}

      {result && (
        <div className="modal__result">
          {result.text}{" "}
          {result.file && (
            <button
              type="button"
              className="modal__link"
              onClick={() => api.showSavedFile().catch((err) => setError(errorText(err)))}
            >
              Show in folder
            </button>
          )}
        </div>
      )}
      {error && <div className="modal__error">{error}</div>}
    </form>
  );
}
