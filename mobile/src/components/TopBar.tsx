import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Bell, BellOff, Search, Settings, Star, Terminal as TerminalIcon, X} from 'lucide-react-native';
import type {PeerStatus, PresenceState} from '@shared/types';
import type {ThemeColors} from '../theme/theme';
import {formatLastSeen} from '../lib/format';

interface Props {
  colors: ThemeColors;
  peer: PeerStatus;
  peerName: string;
  typing: boolean;
  searchOpen: boolean;
  searchQuery: string;
  notificationsEnabled: boolean;
  onSearchChange: (value: string) => void;
  onToggleSearch: () => void;
  onToggleNotifications: () => void;
  onStarred: () => void;
  onSettings: () => void;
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
  typing,
  searchOpen,
  searchQuery,
  notificationsEnabled,
  onSearchChange,
  onToggleSearch,
  onToggleNotifications,
  onStarred,
  onSettings,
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
            <Text style={[styles.peerName, {color: colors.fg, fontFamily: colors.font}]} numberOfLines={1}>
              {peerName}
            </Text>
            <View style={styles.status}>
              <View
                style={[
                  styles.dot,
                  {backgroundColor: online ? colors.accent : colors.fgFaint},
                ]}
              />
              <Text
                style={[
                  styles.statusText,
                  {color: typing ? colors.accent : colors.fgDim, fontFamily: colors.font},
                ]}
                numberOfLines={1}>
                {!peer.connected ? 'Connecting…' : typing ? 'typing…' : presenceLabel(peer.state, peer.lastSeen)}
              </Text>
            </View>
          </View>

          <View style={styles.actions}>
            <Pressable style={styles.iconBtn} onPress={onToggleSearch} hitSlop={6} accessibilityLabel="Search">
              <Search size={20} color={iconColor} />
            </Pressable>
            <Pressable style={styles.iconBtn} onPress={onStarred} hitSlop={6} accessibilityLabel="Starred messages">
              <Star size={20} color={iconColor} />
            </Pressable>
            <Pressable
              style={styles.iconBtn}
              onPress={onToggleNotifications}
              hitSlop={6}
              accessibilityLabel={notificationsEnabled ? 'Disable notifications' : 'Enable notifications'}>
              {notificationsEnabled ? <Bell size={20} color={iconColor} /> : <BellOff size={20} color={iconColor} />}
            </Pressable>
            <Pressable style={styles.iconBtn} onPress={onSettings} hitSlop={6} accessibilityLabel="Settings">
              <Settings size={20} color={iconColor} />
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
