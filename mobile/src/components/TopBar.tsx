// The chat top bar, like desktop/src/components/TopBar.tsx: the other person and whether
// they are online, and the actions. The terminal view has only search, settings and lock,
// as words; the rest is in the settings. A search takes the place of all of it.

import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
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
} from 'lucide-react-native';
import {DEMO_STATE} from '@shared/demo';
import {formatLastSeen} from '@shared/format';
import {THEMES, type Look, type PeerStatus, type Theme} from '@shared/types';

import {inDemo} from '../lib/demo';
import {TERMINAL, useColors} from '../theme/theme';

/** Where the search is: the newest match is number 1. */
export interface SearchPosition {
  /** 0 = at none of them. */
  current: number;
  total: number;
  /** There are more matches than the search shows. */
  more: boolean;
}

interface Props {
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

interface Action {
  /** Set for what the terminal view shows too. */
  word?: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  off?: boolean;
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
}: Props) {
  const colors = useColors();
  const {terminal, font} = colors;
  const online = peer.connected && peer.state !== 'OFFLINE';
  const nextTheme = THEMES[(THEMES.indexOf(look.theme) + 1) % THEMES.length];
  const status = !peer.connected
    ? 'Connecting…'
    : typing
      ? 'typing…'
      : online
        ? inDemo()
          ? DEMO_STATE
          : 'Online'
        : formatLastSeen(peer.lastSeen, look.clock);

  const actions: Action[] = [
    {word: 'search', label: 'Search', icon: Search, run: onToggleSearch},
    {label: 'Starred messages', icon: Star, run: onStarred},
    {
      label: notificationsEnabled ? 'Disable notifications' : 'Enable notifications',
      icon: notificationsEnabled ? Bell : BellOff,
      run: onToggleNotifications,
    },
    {
      label: nextTheme === 'terminal' ? 'Terminal view' : `Bubbles, ${nextTheme}`,
      icon: SunMoon,
      run: () => onThemeChange(nextTheme),
    },
    {word: 'settings', label: 'Settings', icon: Settings, run: onSettings},
    {word: 'lock', label: 'Lock the chat', icon: Lock, run: onLock},
  ];
  const searchActions: Action[] = [
    {word: 'older', label: 'Older match', icon: ChevronUp, run: () => onSearchStep(1), off: !position?.total},
    {word: 'newer', label: 'Newer match', icon: ChevronDown, run: () => onSearchStep(-1), off: !position?.total},
    {word: 'close', label: 'Close search', icon: X, run: onToggleSearch},
  ];
  const buttons = (list: Action[]) => (
    <View style={[styles.actions, terminal && styles.words]}>
      {list
        .filter(({word}) => word || !terminal)
        .map(({word, label, icon: Icon, run, off}) => (
          <Pressable
            key={label}
            style={[!terminal && styles.icon, off && styles.off]}
            onPress={run}
            disabled={off}
            hitSlop={terminal ? {top: 12, bottom: 12, left: 6, right: 6} : 4}
            accessibilityRole="button"
            accessibilityLabel={label}>
            {terminal ? (
              <Text style={{color: colors.fgDim, fontFamily: font, fontSize: 13}}>{word}</Text>
            ) : (
              <Icon size={20} color={colors.fgDim} />
            )}
          </Pressable>
        ))}
    </View>
  );

  const bar = [styles.bar, {backgroundColor: colors.bgPanel, borderBottomColor: colors.line}];

  if (searchOpen) {
    return (
      <View style={bar}>
        <View
          style={[styles.search, {backgroundColor: colors.bgElevated, borderColor: colors.line, borderRadius: colors.radius}]}>
          <TextInput
            style={[styles.searchInput, {color: colors.fg, fontFamily: font}]}
            placeholder="Search conversation…"
            placeholderTextColor={colors.fgFaint}
            value={searchQuery}
            onChangeText={onSearchChange}
            onSubmitEditing={() => onSearchStep(1)}
            submitBehavior="submit"
            returnKeyType="search"
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Search conversation"
          />
          {position && (
            <Text style={{color: colors.fgDim, fontFamily: font, fontSize: 12.5}} numberOfLines={1}>
              {position.total ? `${position.current || '-'}/${position.total}${position.more ? '+' : ''}` : 'none'}
            </Text>
          )}
        </View>
        {buttons(searchActions)}
      </View>
    );
  }

  return (
    <View style={bar}>
      <View style={styles.identity}>
        <Text
          style={[styles.name, {color: terminal ? TERMINAL.cyan : colors.fg, fontFamily: font, fontSize: terminal ? 14 : 16}]}
          numberOfLines={1}>
          {peerName}
        </Text>
        <View style={styles.status}>
          <View style={[styles.dot, {backgroundColor: online ? colors.accent : colors.fgFaint}]} />
          <Text
            style={{color: typing ? colors.accent : colors.fgDim, fontFamily: font, fontSize: 12.5, flexShrink: 1}}
            numberOfLines={1}>
            {status}
          </Text>
        </View>
      </View>
      {buttons(actions)}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: 1,
  },
  identity: {flexShrink: 1},
  name: {fontWeight: '700'},
  status: {flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1},
  dot: {width: 8, height: 8, borderRadius: 4},
  actions: {flexDirection: 'row', alignItems: 'center'},
  words: {gap: 16},
  icon: {width: 37, height: 38, alignItems: 'center', justifyContent: 'center'},
  off: {opacity: 0.4},
  search: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, paddingHorizontal: 10},
  searchInput: {flex: 1, minWidth: 0, fontSize: 14.5, paddingVertical: 7},
});
