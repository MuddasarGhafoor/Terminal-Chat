// The chat top bar.
//
// Left side  : the peer's name and their live presence (Online / Offline /
//              last seen) - no avatar.
// Right side : the actions (search, starred, notifications, view, settings,
//              lock): icons with hover tooltips, or words in the terminal view.
//              Activating search swaps them for a compact search input that
//              lives inside the bar.

import { useEffect, useRef } from "react";
import { Search, Bell, BellOff, Lock, Settings, Star, SunMoon, X, type LucideIcon } from "lucide-react";
import { THEMES, type PeerStatus, type PresenceState, type Theme } from "../types";
import { formatLastSeen } from "../lib/format";

interface TopBarProps {
  peer: PeerStatus;
  peerName: string;
  typing: boolean;
  theme: Theme;
  searchOpen: boolean;
  searchQuery: string;
  notificationsEnabled: boolean;
  onSearchChange: (value: string) => void;
  onToggleSearch: () => void;
  onToggleNotifications: () => void;
  onThemeChange: (theme: Theme) => void;
  onStarred: () => void;
  onSettings: () => void;
  onLock: () => void;
}

function presenceLabel(state: PresenceState, lastSeen: number | null): string {
  switch (state) {
    case "CHAT_ACTIVE":
    case "TERMINAL_OPEN":
      return "Online";
    case "OFFLINE":
    default:
      return formatLastSeen(lastSeen);
  }
}

export function TopBar({
  peer,
  peerName,
  typing,
  theme,
  searchOpen,
  searchQuery,
  notificationsEnabled,
  onSearchChange,
  onToggleSearch,
  onToggleNotifications,
  onThemeChange,
  onStarred,
  onSettings,
  onLock,
}: TopBarProps) {
  const online = peer.connected && peer.state !== "OFFLINE";
  const nextTheme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  const terminal = theme === "terminal";
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  const actions: { word: string; label: string; icon: LucideIcon; run: () => void }[] = [
    { word: "search", label: "Search", icon: Search, run: onToggleSearch },
    { word: "starred", label: "Starred messages", icon: Star, run: onStarred },
    {
      word: notificationsEnabled ? "alerts:on" : "alerts:off",
      label: notificationsEnabled ? "Disable notifications" : "Enable notifications",
      icon: notificationsEnabled ? Bell : BellOff,
      run: onToggleNotifications,
    },
    {
      word: "view",
      label: nextTheme === "terminal" ? "Terminal view" : `Bubbles, ${nextTheme}`,
      icon: SunMoon,
      run: () => onThemeChange(nextTheme),
    },
    { word: "settings", label: "Settings", icon: Settings, run: onSettings },
    { word: "lock", label: "Lock the chat", icon: Lock, run: onLock },
  ];

  return (
    <header className="topbar">
      <div className="topbar__identity">
        <div className="topbar__meta">
          <div className="topbar__name">{peerName}</div>
          <div className={`topbar__status ${online ? "is-online" : "is-offline"}`}>
            <span className="topbar__dot" />
            {!peer.connected
              ? "Connecting…"
              : typing
                ? <span className="topbar__typing">typing<i /><i /><i /></span>
                : presenceLabel(peer.state, peer.lastSeen)}
          </div>
        </div>
      </div>

      {searchOpen ? (
        <div className="topbar__search">
          <Search className="topbar__search-icon" size={16} aria-hidden />
          <input
            ref={searchRef}
            className="topbar__search-input"
            placeholder="Search conversation…"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onToggleSearch();
            }}
          />
          <button
            type="button"
            className="topbar__icon-btn"
            onClick={onToggleSearch}
            data-tip="Close search"
            aria-label="Close search"
          >
            {terminal ? "close" : <X size={18} />}
          </button>
        </div>
      ) : (
        <div className="topbar__actions">
          {actions.map(({ word, label, icon: Icon, run }) => (
            <button
              key={label}
              type="button"
              className="topbar__icon-btn"
              onClick={run}
              data-tip={label}
              aria-label={label}
            >
              {terminal ? word : <Icon size={18} />}
            </button>
          ))}
        </div>
      )}
    </header>
  );
}
