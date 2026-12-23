import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Bell, BellOff, Moon, Search, Sun, Terminal as TerminalIcon, Trash2, X} from 'lucide-react-native';
import type {PeerStatus, PresenceState, Theme} from '@shared/types';
import type {ThemeColors} from '../theme/theme';
import {formatLastSeen} from '../lib/format';

interface Props {
  colors: ThemeColors;
  peer: PeerStatus;
  peerName: string;
  theme: Theme;
  searchOpen: boolean;
  searchQuery: string;
  notificationsEnabled: boolean;
  onSearchChange: (value: string) => void;
  onToggleSearch: () => void;
  onToggleNotifications: () => void;
  onToggleTheme: () => void;
  onDelete: () => void;
  onReturnToTerminal: () => void;
}

function presenceLabel(state: PresenceState, lastSeen: number | null): string {
  if (state === 'CHAT_ACTIVE' || state === 'TERMINAL_OPEN') return 'Online';
  return formatLastSeen(lastSeen);
}

export function TopBar({
  colors,
  peer,
  peerName,
  theme,
  searchOpen,
  searchQuery,
  notificationsEnabled,
  onSearchChange,
  onToggleSearch,
  onToggleNotifications,
  onToggleTheme,
  onDelete,
  onReturnToTerminal,
}: Props) {
  const online = peer.connected && peer.state !== 'OFFLINE';
  const iconColor = colors.fgDim;

  return (
    <View style={[styles.bar, {backgroundColor: colors.bgPanel, borderBottomColor: colors.border}]}>
      {searchOpen ? (
        <View style={[styles.search, {backgroundColor: colors.bgElevated, borderColor: colors.border}]}>
          <Search size={16} color={colors.fgDim} />
          <TextInput
            style={[styles.searchInput, {color: colors.fg}]}
            placeholder="Search conversation…"
            placeholderTextColor={colors.fgFaint}
            value={searchQuery}
            onChangeText={onSearchChange}
            autoFocus
            autoCapitalize="none"
          />
          <Pressable onPress={onToggleSearch} hitSlop={8} accessibilityLabel="Close search">
            <X size={18} color={colors.fgDim} />
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.identity}>
            <Text style={[styles.peerName, {color: colors.fg}]} numberOfLines={1}>
              {peerName}
            </Text>
            <View style={styles.status}>
              <View
                style={[
                  styles.dot,
                  {backgroundColor: online ? colors.accent : colors.fgFaint},
                ]}
              />
              <Text style={[styles.statusText, {color: colors.fgDim}]} numberOfLines={1}>
                {peer.connected ? presenceLabel(peer.state, peer.lastSeen) : 'Connecting…'}
              </Text>
            </View>
          </View>

          <View style={styles.actions}>
            <Pressable style={styles.iconBtn} onPress={onToggleSearch} hitSlop={6} accessibilityLabel="Search">
              <Search size={20} color={iconColor} />
            </Pressable>
            <Pressable
              style={styles.iconBtn}
              onPress={onToggleNotifications}
              hitSlop={6}
              accessibilityLabel={notificationsEnabled ? 'Disable notifications' : 'Enable notifications'}>
              {notificationsEnabled ? <Bell size={20} color={iconColor} /> : <BellOff size={20} color={iconColor} />}
            </Pressable>
            <Pressable style={styles.iconBtn} onPress={onToggleTheme} hitSlop={6} accessibilityLabel="Toggle theme">
              {theme === 'dark' ? <Sun size={20} color={iconColor} /> : <Moon size={20} color={iconColor} />}
            </Pressable>
            <Pressable style={styles.iconBtn} onPress={onDelete} hitSlop={6} accessibilityLabel="Delete chat">
              <Trash2 size={20} color={iconColor} />
            </Pressable>
            <Pressable
              style={styles.iconBtn}
              onPress={onReturnToTerminal}
              hitSlop={6}
              accessibilityLabel="Return to terminal">
              <TerminalIcon size={20} color={iconColor} />
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  identity: {
    flexShrink: 1,
    justifyContent: 'center',
  },
  peerName: {
    fontSize: 16,
    fontWeight: '600',
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 1,
    flexShrink: 1,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 13,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
  },
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    padding: 0,
  },
});
