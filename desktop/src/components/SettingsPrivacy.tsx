// Settings: locking and hiding the chat, the password, and deleting everything.

import { useState } from "react";
import { api, errorText } from "../api";
import { useDeviceOptions } from "../hooks/useDeviceOptions";
import type { PanicKey } from "../types";
import { SettingsGroup } from "./SettingsGroup";

interface SettingsPrivacyProps {
  autoLock: number;
  onAutoLockChange: (minutes: number) => void;
  onPanicKeyChange: (key: PanicKey) => void;
  onDecoyChange: (enabled: boolean) => void;
  onDeleteChat: () => void;
  onBusy: (busy: boolean) => void;
}

const AUTO_LOCK_CHOICES = [1, 2, 5, 10, 15, 30, 60];
const PANIC_KEYS: PanicKey[] = ["F6", "F7", "F8", "F9", "Pause"];
/** Only Windows tells the app when it is locked. */
const ON_WINDOWS = navigator.userAgent.includes("Windows");
/** Linux has no way to keep a window out of screenshots. */
const ON_LINUX = navigator.userAgent.includes("Linux");

export function SettingsPrivacy(props: SettingsPrivacyProps) {
  const { options, error, change } = useDeviceOptions();
  const [changing, setChanging] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  if (changing) {
    return (
      <ChangePassword
        onBusy={props.onBusy}
        onDone={(done) => {
          setChanging(false);
          setResult(done ? "The password was changed." : null);
        }}
      />
    );
  }

  return (
    <>
      {result && <div className="settings__note">{result}</div>}
      {error && <div className="settings__note is-error">{error}</div>}
      <div className="settings__groups">
        <SettingsGroup title="Locking">
          <label className="setting">
            <span>Lock the chat when not used</span>
            <select
              className="setting__select"
              value={props.autoLock}
              onChange={(e) => props.onAutoLockChange(Number(e.target.value))}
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
            <span>
              Panic key
              <span className="setting__hint">One press locks the chat, also from another program.</span>
            </span>
            <select
              className="setting__select"
              value={options?.panicKey ?? "Off"}
              disabled={!options}
              onChange={(e) => {
                const key = e.target.value as PanicKey;
                props.onPanicKeyChange(key);
                void change(api.setPanicKey(key));
              }}
            >
              <option value="Off">Off</option>
              {PANIC_KEYS.map((key) => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </select>
          </label>

          {ON_WINDOWS && (
            <label className="setting">
              <span>Lock the chat when Windows is locked</span>
              <input
                type="checkbox"
                checked={options?.lockWithSystem ?? false}
                disabled={!options}
                onChange={(e) => void change(api.setLockWithSystem(e.target.checked))}
              />
            </label>
          )}
        </SettingsGroup>
        <SettingsGroup title="Hiding">
          {!ON_LINUX && (
            <label className="setting">
              <span>
                Hide the window from screenshots
                <span className="setting__hint">Also from recordings and screen sharing. You still see it yourself.</span>
              </span>
              <input
                type="checkbox"
                checked={options?.hideFromCapture ?? false}
                disabled={!options}
                onChange={(e) => void change(api.setHideFromCapture(e.target.checked))}
              />
            </label>
          )}

          <label className="setting">
            <span>
              Hide behind a busy terminal
              <span className="setting__hint">
                Made-up system messages instead of the start screen. Ctrl+C ends them.
              </span>
            </span>
            <input
              type="checkbox"
              checked={options?.decoyTerminal ?? false}
              disabled={!options}
              onChange={(e) => {
                props.onDecoyChange(e.target.checked);
                void change(api.setDecoyTerminal(e.target.checked));
              }}
            />
          </label>
        </SettingsGroup>
        <SettingsGroup title="Password">
          <div className="setting">
            <span>
              Password of this computer
              <span className="setting__hint">Your phone keeps its own.</span>
            </span>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                setResult(null);
                setChanging(true);
              }}
            >
              Change password
            </button>
          </div>
        </SettingsGroup>
        <SettingsGroup title="Delete">
          <div className="setting">
            <span>
              Chat on this computer
              <span className="setting__hint">The other person keeps their copy.</span>
            </span>
            <button type="button" className="btn btn--danger-outline" onClick={props.onDeleteChat}>
              Delete chat
            </button>
          </div>
        </SettingsGroup>
      </div>
    </>
  );
}

function ChangePassword({ onDone, onBusy }: { onDone: (changed: boolean) => void; onBusy: (busy: boolean) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (next !== repeat) {
      setError("The new passwords are not the same.");
      return;
    }
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      onDone(true);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    } finally {
      onBusy(false);
    }
  };

  const field = (label: string, value: string, change: (value: string) => void, autoFocus = false) => (
    <input
      className="modal__input"
      type="password"
      placeholder={label}
      aria-label={label}
      autoComplete="off"
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => change(e.target.value)}
      disabled={busy}
    />
  );

  return (
    <SettingsGroup title="Change password">
      <form className="settings__form" onSubmit={submit}>
        <p className="modal__body">
          The new password counts on this computer only. Your phone and the backups you saved so far keep the old
          one. A forgotten password cannot be recovered.
        </p>
        {field("Current password", current, setCurrent, true)}
        {field("New password (at least 10 characters)", next, setNext)}
        {field("New password again", repeat, setRepeat)}
        {error && <div className="modal__error">{error}</div>}
        <div className="modal__row">
          <button type="button" className="btn btn--ghost" onClick={() => onDone(false)} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || !current || !next || !repeat}>
            {busy ? "Working…" : "Change password"}
          </button>
        </div>
      </form>
    </SettingsGroup>
  );
}
