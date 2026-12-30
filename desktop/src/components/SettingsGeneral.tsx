// Settings: notifications, starred messages, starting and closing, new versions, the
// log file.

import { useEffect, useState } from "react";
import { DOWNLOAD_PAGE, lookForUpdate, UPDATES_HINT, type UpdateAnswer } from "@shared/updates";
import { api } from "../api";
import type { Bootstrap } from "../types";
import { useDeviceOptions } from "../hooks/useDeviceOptions";
import { SettingsGroup } from "./SettingsGroup";

interface SettingsGeneralProps {
  notificationsEnabled: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onStarred: () => void;
}

export function SettingsGeneral({ notificationsEnabled, onNotificationsChange, onStarred }: SettingsGeneralProps) {
  const { options, error, change } = useDeviceOptions();
  const [app, setApp] = useState<Bootstrap | null>(null);
  const [update, setUpdate] = useState<UpdateAnswer | "asking" | null>(null);
  useEffect(() => void api.getBootstrap().then(setApp, () => undefined), []);

  const look = async (current: Bootstrap) => {
    setUpdate("asking");
    setUpdate(await lookForUpdate(current.appVersion, current.builtIn));
  };
  const found = update === "asking" ? null : update;

  return (
    <>
      {error && <div className="settings__note is-error">{error}</div>}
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
      <SettingsGroup title="Updates">
        <div className="setting">
          <span>
            Version {app?.appVersion}
            <span className="setting__hint" role="status">
              {found?.text ?? UPDATES_HINT}
            </span>
          </span>
          {found?.newer ? (
            <button type="button" className="btn btn--primary" onClick={() => void change(api.openLink(DOWNLOAD_PAGE))}>
              Open the download page
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={!app || update === "asking"}
              onClick={() => void look(app!)}
            >
              {update === "asking" ? "Looking…" : "Look for updates"}
            </button>
          )}
        </div>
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
    </>
  );
}
