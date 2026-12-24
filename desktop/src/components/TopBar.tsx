// The chat top bar.
//
// Left side  : the peer's name and their live presence (Online / Offline /
//              last seen) - no avatar.
// Right side : icon-only actions (search, starred, notifications, theme,
//              settings, terminal) with hover tooltips. Activating search swaps
//              the actions for a compact search input that lives inside the bar.

import { useEffect, useRef } from "react";
import { Search, Bell, BellOff, Settings, Star, SunMoon, TerminalSquare, X } from "lucide-react";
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
  onReturnToTerminal: () => void;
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
  onReturnToTerminal,
}: TopBarProps) {
  const online = peer.connected && peer.state !== "OFFLINE";
  const nextTheme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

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
            <X size={18} />
          </button>
        </div>
      ) : (
        <div className="topbar__actions">
          <button
            type="button"
            className="topbar__icon-btn"
            onClick={onToggleSearch}
            data-tip="Search"
            aria-label="Search"
          >
            <Search size={18} />
          </button>
          <button
            type="button"
            className="topbar__icon-btn"
            onClick={onStarred}
            data-tip="Starred messages"
            aria-label="Starred messages"
          >
            <Star size={18} />
          </button>
          <button
            type="button"
            className="topbar__icon-btn"
            onClick={onToggleNotifications}
            data-tip={notificationsEnabled ? "Disable notifications" : "Enable notifications"}
            aria-label={notificationsEnabled ? "Disable notifications" : "Enable notifications"}
            aria-pressed={notificationsEnabled}
          >
            {notificationsEnabled ? <Bell size={18} /> : <BellOff size={18} />}
          </button>
          <button
            type="button"
            className="topbar__icon-btn"
            onClick={() => onThemeChange(nextTheme)}
            data-tip={`${nextTheme[0].toUpperCase()}${nextTheme.slice(1)} theme`}
            aria-label={`Change to the ${nextTheme} theme`}
          >
            <SunMoon size={18} />
          </button>
          <button
            type="button"
            className="topbar__icon-btn"
            onClick={onSettings}
            data-tip="Settings"
            aria-label="Settings"
          >
            <Settings size={18} />
          </button>
          <button
            type="button"
            className="topbar__icon-btn"
            onClick={onReturnToTerminal}
            data-tip="Return to terminal"
            aria-label="Return to terminal"
          >
            <TerminalSquare size={18} />
          </button>
        </div>
      )}
    </header>
  );
}
