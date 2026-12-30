// The chat top bar.
//
// Left side  : the peer's name and their live presence (Online / Offline /
//              last seen) - no avatar.
// Right side : the actions (search, starred, notifications, view, settings,
//              lock) as icons with hover tooltips. The terminal view has only
//              search, settings and lock, as words; the rest is in the settings.
//              Activating search swaps them for a search input that lives inside
//              the bar, with the number of matches and steps through them.

import { useEffect, useRef } from "react";
import {
  Bell,
  BellOff,
  ChevronDown,
  ChevronUp,
  Lock,
  Search,
  Settings,
  Star,
  SunMoon,
  X,
  type LucideIcon,
} from "lucide-react";
import { THEMES, type Look, type PeerStatus, type PresenceState, type Theme } from "../types";
import { DEMO_STATE } from "@shared/demo";
import { formatLastSeen } from "@shared/format";
import { inDemo } from "../demo";

/** Where the search is: the newest match is number 1. */
export interface SearchPosition {
  /** 0 = at none of them. */
  current: number;
  total: number;
  /** There are more matches than the search shows. */
  more: boolean;
}

interface TopBarProps {
  peer: PeerStatus;
  peerName: string;
  typing: boolean;
  look: Look;
  searchOpen: boolean;
  searchQuery: string;
  /** null while nothing is searched. */
  position: SearchPosition | null;
  notificationsEnabled: boolean;
  onSearchChange: (value: string) => void;
  /** 1 goes to the match before this one in the chat, -1 to the one after it. */
  onSearchStep: (step: 1 | -1) => void;
  onToggleSearch: () => void;
  onToggleNotifications: () => void;
  onThemeChange: (theme: Theme) => void;
  onStarred: () => void;
  onSettings: () => void;
  onLock: () => void;
}

function presenceLabel(state: PresenceState, lastSeen: number | null, look: Look): string {
  switch (state) {
    case "CHAT_ACTIVE":
    case "TERMINAL_OPEN":
      return inDemo() ? DEMO_STATE : "Online";
    case "OFFLINE":
    default:
      return formatLastSeen(lastSeen, look.clock);
  }
}

export function TopBar({
  peer,
  peerName,
  typing,
  look,
  searchOpen,
  searchQuery,
  position,
  notificationsEnabled,
  onSearchChange,
  onSearchStep,
  onToggleSearch,
  onToggleNotifications,
  onThemeChange,
  onStarred,
  onSettings,
  onLock,
}: TopBarProps) {
  const online = peer.connected && peer.state !== "OFFLINE";
  const nextTheme = THEMES[(THEMES.indexOf(look.theme) + 1) % THEMES.length];
  const terminal = look.theme === "terminal";
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  /** `word` is there for what the terminal view shows too. */
  const actions: { word?: string; label: string; icon: LucideIcon; run: () => void }[] = [
    { word: "search", label: "Search", icon: Search, run: onToggleSearch },
    { label: "Starred messages", icon: Star, run: onStarred },
    {
      label: notificationsEnabled ? "Disable notifications" : "Enable notifications",
      icon: notificationsEnabled ? Bell : BellOff,
      run: onToggleNotifications,
    },
    {
      label: nextTheme === "terminal" ? "Terminal view" : `Bubbles, ${nextTheme}`,
      icon: SunMoon,
      run: () => onThemeChange(nextTheme),
    },
    { word: "settings", label: "Settings", icon: Settings, run: onSettings },
    { word: "lock", label: "Lock the chat", icon: Lock, run: onLock },
  ];

  const searchActions: { word: string; label: string; icon: LucideIcon; run: () => void; off?: boolean }[] = [
    { word: "older", label: "Older match (Enter)", icon: ChevronUp, run: () => onSearchStep(1), off: !position?.total },
    {
      word: "newer",
      label: "Newer match (Shift+Enter)",
      icon: ChevronDown,
      run: () => onSearchStep(-1),
      off: !position?.total,
    },
    { word: "close", label: "Close search", icon: X, run: onToggleSearch },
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
                : presenceLabel(peer.state, peer.lastSeen, look)}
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
              const older = e.key === "ArrowUp" || (e.key === "Enter" && !e.shiftKey);
              if (!older && e.key !== "ArrowDown" && e.key !== "Enter") return;
              e.preventDefault();
              onSearchStep(older ? 1 : -1);
            }}
          />
          {position && (
            <span className="topbar__search-count" role="status">
              {position.total
                ? `${position.current || "-"} of ${position.total}${position.more ? "+" : ""}`
                : "no matches"}
            </span>
          )}
          {searchActions.map(({ word, label, icon: Icon, run, off }) => (
            <button
              key={word}
              type="button"
              className="topbar__icon-btn"
              onClick={run}
              disabled={off}
              data-tip={label}
              aria-label={label}
            >
              {terminal ? word : <Icon size={18} />}
            </button>
          ))}
        </div>
      ) : (
        <div className="topbar__actions">
          {(terminal ? actions.filter((action) => action.word) : actions).map(({ word, label, icon: Icon, run }) => (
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
