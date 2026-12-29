// Settings: notifications, starred messages, starting and closing, the log file.

import { api } from "../api";
import { useDeviceOptions } from "../hooks/useDeviceOptions";
import { SettingsGroup } from "./SettingsGroup";

interface SettingsGeneralProps {
  notificationsEnabled: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onStarred: () => void;
}

export function SettingsGeneral({ notificationsEnabled, onNotificationsChange, onStarred }: SettingsGeneralProps) {
  const { options, error, change } = useDeviceOptions();
  return (
    <>
      {error && <div className="settings__note is-error">{error}</div>}
      <div className="settings__groups">
        <SettingsGroup title="Messages">
          <label className="setting">
            <span>
              Notifications
              <span className="setting__hint">They never show what a message says.</span>
            </span>
            <input
              type="checkbox"
              checked={notificationsEnabled}
              onChange={(e) => onNotificationsChange(e.target.checked)}
            />
          </label>

          <div className="setting">
            <span>
              Starred messages
              <span className="setting__hint">Only you can see your stars.</span>
            </span>
            <button type="button" className="btn btn--ghost" onClick={onStarred}>
              Show
            </button>
          </div>
        </SettingsGroup>
        <SettingsGroup title="Starting and closing">
          <label className="setting">
            <span>Keep running in the tray when the window is closed</span>
            <input
              type="checkbox"
              checked={options?.closeToTray ?? false}
              disabled={!options}
              onChange={(e) => void change(api.setCloseToTray(e.target.checked))}
            />
          </label>

          <label className="setting">
            <span>Start with Windows, in the tray</span>
            <input
              type="checkbox"
              checked={options?.startWithSystem ?? false}
              disabled={!options}
              onChange={(e) => void change(api.setStartWithSystem(e.target.checked))}
            />
          </label>
        </SettingsGroup>
        <SettingsGroup title="Problems">
          <div className="setting">
            <span>
              Log file
              <span className="setting__hint">Technical events and errors, never messages or passwords.</span>
            </span>
            <button type="button" className="btn btn--ghost" onClick={() => void change(api.showFile("log"))}>
              Show in folder
            </button>
          </div>
        </SettingsGroup>
      </div>
    </>
  );
}
