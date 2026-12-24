import React from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Bell, BellOff, Lock, Search, Settings, Star, X} from 'lucide-react-native';
import type {PeerStatus, PresenceState} from '@shared/types';
import {FONT_MONO, TERMINAL, type ThemeColors} from '../theme/theme';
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
  /** Go to the next view; only a word in the terminal view. */
  onView: () => void;
  onLock: () => void;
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
  onView,
  onLock,
}: Props) {
  const online = peer.connected && peer.state !== 'OFFLINE';
  const iconColor = colors.fgDim;
  const status = !peer.connected ? 'Connecting…' : typing ? 'typing…' : presenceLabel(peer.state, peer.lastSeen);

  if (colors.terminal && !searchOpen) {
    const words: [string, string, () => void][] = [
      ['search', 'Search', onToggleSearch],
      ['starred', 'Starred messages', onStarred],
      [
        notificationsEnabled ? 'alerts:on' : 'alerts:off',
        notificationsEnabled ? 'Disable notifications' : 'Enable notifications',
        onToggleNotifications,
      ],
      ['view', 'Next view', onView],
      ['settings', 'Settings', onSettings],
      ['lock', 'Lock the chat', onLock],
    ];
    return (
      <View style={[styles.console, {backgroundColor: colors.bgPanel, borderBottomColor: colors.border}]}>
        <Text style={[styles.word, {color: online ? colors.accent : colors.fgDim}]} numberOfLines={1}>
          <Text style={[styles.consoleName, {color: TERMINAL.cyan}]}>{peerName}</Text> [{status}]
        </Text>
        <View style={styles.words}>
          {words.map(([word, label, run]) => (
            <Pressable key={label} onPress={run} hitSlop={{top: 8, bottom: 10, left: 5, right: 5}} accessibilityLabel={label}>
              <Text style={[styles.word, {color: iconColor}]}>{word}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }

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
                {status}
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
              onPress={onLock}
              hitSlop={6}
              accessibilityLabel="Lock the chat">
              <Lock size={20} color={iconColor} />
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
  console: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 9,
    gap: 9,
    borderBottomWidth: 1,
  },
  consoleName: {fontSize: 14, fontWeight: '700'},
  words: {flexDirection: 'row', flexWrap: 'wrap', gap: 14},
  word: {fontFamily: FONT_MONO, fontSize: 12.5},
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
