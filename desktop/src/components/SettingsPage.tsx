// The settings: a page over the whole window, in sections.

import { useEffect, useRef, useState } from "react";
import { DatabaseBackup, Files, Palette, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { useEscape } from "../hooks/useEscape";
import { DEMO_NOTE } from "@shared/demo";
import { inDemo } from "../demo";
import type { Look, Message, PanicKey } from "../types";
import { SettingsAppearance } from "./SettingsAppearance";
import { SettingsBackup } from "./SettingsBackup";
import { SettingsFiles } from "./SettingsFiles";
import { SettingsGeneral } from "./SettingsGeneral";
import { SettingsPrivacy } from "./SettingsPrivacy";

interface SettingsPageProps {
  userName: string;
  peerName: string;
  look: Look;
  autoLock: number;
  onLookChange: (look: Look) => void;
  onAutoLockChange: (minutes: number) => void;
  onPanicKeyChange: (key: PanicKey) => void;
  onDecoyChange: (enabled: boolean) => void;
  notificationsEnabled: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onStarred: () => void;
  onDeleteChat: () => void;
  onShowFile: (message: Message) => void;
  /** Close the settings and go to a message. */
  onJump: (id: string) => void;
  /** A backup was read; the list on screen is out of date. */
  onRestored: () => void;
  /** A dialog is on top, so the Escape key is not for this page. */
  covered: boolean;
  onClose: () => void;
}

const SECTIONS = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "privacy", label: "Privacy", icon: ShieldCheck },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "files", label: "Files", icon: Files },
  { id: "backup", label: "Backup & export", icon: DatabaseBackup },
] as const;

type Section = (typeof SECTIONS)[number]["id"];

export function SettingsPage(props: SettingsPageProps) {
  const [section, setSection] = useState<Section>("general");
  // Something that must not be interrupted is running.
  const [busy, setBusy] = useState(false);
  useEscape(props.onClose, !busy && !props.covered);

  // Keys must not reach the chat behind it.
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    pageRef.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  return (
    <div className="settings" role="dialog" aria-modal="true" aria-label="Settings" tabIndex={-1} ref={pageRef}>
      <header className="settings__head">
        <h2>Settings</h2>
        <button type="button" className="btn btn--ghost" onClick={props.onClose} disabled={busy} title="Escape">
          Back to chat
        </button>
      </header>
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
        {/* Each section begins at its top. */}
        <div className="settings__page" role="tabpanel" key={section}>
          {inDemo() && <div className="settings__note">{DEMO_NOTE}</div>}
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
            <SettingsAppearance look={props.look} onChange={props.onLookChange} />
          )}
          {section === "files" && (
            <SettingsFiles
              peerName={props.peerName}
              clock={props.look.clock}
              onShow={props.onShowFile}
              onJump={props.onJump}
            />
          )}
          {section === "backup" && (
            <SettingsBackup
              userName={props.userName}
              peerName={props.peerName}
              clock={props.look.clock}
              onRestored={props.onRestored}
              onBusy={setBusy}
            />
          )}
        </div>
      </div>
    </div>
  );
}
