// Settings of this computer, and the encrypted backup.

import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../api";
import type { DeviceOptions } from "../types";

interface SettingsDialogProps {
  autoLock: number;
  onAutoLockChange: (minutes: number) => void;
  /** A backup was read; the list on screen is out of date. */
  onRestored: () => void;
  onClose: () => void;
}

const AUTO_LOCK_CHOICES = [1, 2, 5, 10, 15, 30, 60];

type Backup = { kind: "save" } | { kind: "restore"; content: string; name: string };

export function SettingsDialog({ autoLock, onAutoLockChange, onRestored, onClose }: SettingsDialogProps) {
  const [options, setOptions] = useState<DeviceOptions | null>(null);
  const [backup, setBackup] = useState<Backup | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ text: string; file: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.getDeviceOptions().then(setOptions, (err) => setError(errorText(err)));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  const change = async (key: keyof DeviceOptions, value: boolean) => {
    setError(null);
    try {
      await (key === "closeToTray" ? api.setCloseToTray(value) : api.setStartWithSystem(value));
      setOptions(await api.getDeviceOptions());
    } catch (err) {
      setError(errorText(err));
    }
  };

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

  const runBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backup || busy || !password) return;
    setBusy(true);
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
    }
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Settings">
      <form className="modal" onSubmit={runBackup}>
        <h2 className="modal__title">Settings</h2>

        <label className="setting">
          <span>Return to the terminal when not used</span>
          <select
            className="setting__select"
            value={autoLock}
            onChange={(e) => onAutoLockChange(Number(e.target.value))}
          >
            <option value={0}>Never</option>
            {AUTO_LOCK_CHOICES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes === 1 ? "After 1 minute" : `After ${minutes} minutes`}
              </option>
            ))}
          </select>
        </label>

        <label className="setting">
          <span>Keep running in the tray when the window is closed</span>
          <input
            type="checkbox"
            checked={options?.closeToTray ?? false}
            disabled={!options}
            onChange={(e) => void change("closeToTray", e.target.checked)}
          />
        </label>

        <label className="setting">
          <span>Start with Windows, in the tray</span>
          <input
            type="checkbox"
            checked={options?.startWithSystem ?? false}
            disabled={!options}
            onChange={(e) => void change("startWithSystem", e.target.checked)}
          />
        </label>

        <h3 className="modal__subtitle">Encrypted backup</h3>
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
          </>
        ) : (
          <div className="modal__row">
            <button type="button" className="btn btn--ghost" onClick={() => start({ kind: "save" })}>
              Save a backup
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => fileRef.current?.click()}>
              Restore a backup
            </button>
          </div>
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

        <div className="modal__actions">
          {backup ? (
            <>
              <button type="button" className="btn btn--ghost" onClick={() => start(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn--primary" disabled={busy || !password}>
                {busy ? "Working…" : backup.kind === "save" ? "Save" : "Restore"}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn--primary" onClick={onClose}>
              Close
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
