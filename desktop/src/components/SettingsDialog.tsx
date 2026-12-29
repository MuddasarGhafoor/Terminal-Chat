// Settings, in sections.

import { useState } from "react";
import { DatabaseBackup, Palette, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { useEscape } from "../hooks/useEscape";
import type { Look, PanicKey } from "../types";
import { SettingsAppearance } from "./SettingsAppearance";
import { SettingsBackup } from "./SettingsBackup";
import { SettingsGeneral } from "./SettingsGeneral";
import { SettingsPrivacy } from "./SettingsPrivacy";

interface SettingsDialogProps {
  look: Look;
  userName: string;
  autoLock: number;
  onLookChange: (look: Look) => void;
  onAutoLockChange: (minutes: number) => void;
  onPanicKeyChange: (key: PanicKey) => void;
  onDecoyChange: (enabled: boolean) => void;
  notificationsEnabled: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onStarred: () => void;
  onDeleteChat: () => void;
  /** A backup was read; the list on screen is out of date. */
  onRestored: () => void;
  onClose: () => void;
}

const SECTIONS = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "privacy", label: "Privacy", icon: ShieldCheck },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "backup", label: "Backup", icon: DatabaseBackup },
] as const;

type Section = (typeof SECTIONS)[number]["id"];

export function SettingsDialog(props: SettingsDialogProps) {
  const [section, setSection] = useState<Section>("general");
  // Something that must not be interrupted is running.
  const [busy, setBusy] = useState(false);
  useEscape(props.onClose, !busy);

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="modal modal--wide settings">
        <h2 className="modal__title">Settings</h2>
        <div className="settings__body">
          <nav className="settings__nav" role="tablist" aria-orientation="vertical">
            {SECTIONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={id === section}
                className={`settings__tab ${id === section ? "is-active" : ""}`}
                disabled={busy}
                onClick={() => setSection(id)}
              >
                <Icon size={17} aria-hidden />
                {label}
              </button>
            ))}
          </nav>
          {/* Each page begins at its top. */}
          <div className="settings__page" role="tabpanel" key={section}>
            {section === "general" && (
              <SettingsGeneral
                notificationsEnabled={props.notificationsEnabled}
                onNotificationsChange={props.onNotificationsChange}
                onStarred={props.onStarred}
              />
            )}
            {section === "privacy" && (
              <SettingsPrivacy
                autoLock={props.autoLock}
                onAutoLockChange={props.onAutoLockChange}
                onPanicKeyChange={props.onPanicKeyChange}
                onDecoyChange={props.onDecoyChange}
                onDeleteChat={props.onDeleteChat}
                onBusy={setBusy}
              />
            )}
            {section === "appearance" && (
              <SettingsAppearance look={props.look} userName={props.userName} onChange={props.onLookChange} />
            )}
            {section === "backup" && <SettingsBackup clock={props.look.clock} onRestored={props.onRestored} onBusy={setBusy} />}
          </div>
        </div>
        <div className="modal__actions">
          <button type="button" className="btn btn--primary" onClick={props.onClose} disabled={busy}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
