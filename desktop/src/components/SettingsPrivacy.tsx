// Settings: locking and hiding the chat, the password and the PIN, and deleting
// everything.

import { useState } from "react";
import { isPin } from "@shared/console";
import { api } from "../api";
import { useDeviceOptions } from "../hooks/useDeviceOptions";
import type { PanicKey } from "../types";
import { SecretForm } from "./SecretForm";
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
  const [changing, setChanging] = useState<"password" | "pin" | "noPin" | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const start = (what: NonNullable<typeof changing>) => {
    setResult(null);
    setChanging(what);
  };
  /** The form ended; read the settings again and say what happened. */
  const form = (said: string) => ({
    onBusy: props.onBusy,
    onDone: (done: boolean) => {
      setChanging(null);
      setResult(done ? said : null);
      void change(Promise.resolve());
    },
  });

  if (changing === "password") {
    return (
      <SecretForm
        title="Change password"
        text="The new password counts on this computer only. Your phone and the backups you saved so far keep the old one. A forgotten password cannot be recovered."
        fields={["Current password", "New password (at least 10 characters)", "New password again"]}
        action="Change password"
        check={([, next, repeat]) => (next === repeat ? null : "The new passwords are not the same.")}
        run={([current, next]) => api.changePassword(current, next)}
        {...form("The password was changed.")}
      />
    );
  }
  if (changing === "pin") {
    return (
      <SecretForm
        title={options?.pin ? "Change PIN" : "Set a PIN"}
        text="The PIN opens the chat again after it was locked. When the app itself was started again, the password is needed once. After 5 wrong PINs it is needed too."
        fields={["Password", "New PIN (4 to 8 digits)", "New PIN again"]}
        action="Save PIN"
        check={([, pin, repeat]) =>
          !isPin(pin) ? "A PIN has 4 to 8 digits." : pin === repeat ? null : "The two PINs are not the same."
        }
        run={([password, pin]) => api.setPin(password, pin)}
        {...form("The PIN is set. Lock the chat to try it.")}
      />
    );
  }
  if (changing === "noPin") {
    return (
      <SecretForm
        title="Remove PIN"
        text="From then on the password is needed every time the chat was locked."
        fields={["Password"]}
        action="Remove PIN"
        run={([password]) => api.setPin(password, null)}
        {...form("The PIN was removed.")}
      />
    );
  }

  return (
    <>
      {result && <div className="settings__note">{result}</div>}
      {error && <div className="settings__note is-error">{error}</div>}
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
      <SettingsGroup title="PIN">
        <div className="setting">
          <span>
            PIN for the locked chat
            <span className="setting__hint">
              4 to 8 digits in place of the password, as long as the app keeps running.
            </span>
          </span>
          <span className="setting__choices">
            {options?.pin && (
              <button type="button" className="btn btn--ghost" onClick={() => start("noPin")}>
                Remove
              </button>
            )}
            <button type="button" className="btn btn--ghost" disabled={!options} onClick={() => start("pin")}>
              {options?.pin ? "Change PIN" : "Set a PIN"}
            </button>
          </span>
        </div>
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
            onClick={() => start("password")}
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
    </>
  );
}
