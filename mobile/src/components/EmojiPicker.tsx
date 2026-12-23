import React, {useMemo, useState} from 'react';
import {FlatList, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import type {ThemeColors} from '../theme/theme';
import {EMOJI_CATEGORIES, searchEmojis, type EmojiEntry} from '../lib/emojiData';

interface Props {
  colors: ThemeColors;
  onPick: (emoji: string) => void;
}

const COLUMNS = 8;

export function EmojiPicker({colors, onPick}: Props) {
  const [categoryId, setCategoryId] = useState(EMOJI_CATEGORIES[0].id);
  const [query, setQuery] = useState('');

  const emojis: EmojiEntry[] = useMemo(() => {
    if (query.trim()) return searchEmojis(query);
    return EMOJI_CATEGORIES.find(c => c.id === categoryId)?.emojis ?? [];
  }, [categoryId, query]);

  return (
    <View style={[styles.container, {backgroundColor: colors.bgElevated, borderColor: colors.border}]}>
      <View style={[styles.searchRow, {borderBottomColor: colors.border}]}>
        <TextInput
          style={[styles.search, {backgroundColor: colors.bgPanel, color: colors.fg, borderColor: colors.border}]}
          placeholder="Search emoji…"
          placeholderTextColor={colors.fgFaint}
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>

      {!query.trim() && (
        <View style={[styles.tabs, {borderBottomColor: colors.border}]}>
          {EMOJI_CATEGORIES.map(cat => (
            <Pressable
              key={cat.id}
              onPress={() => setCategoryId(cat.id)}
              style={[styles.tab, cat.id === categoryId && {backgroundColor: colors.bgPanel}]}>
              <Text style={styles.tabIcon}>{cat.icon}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <FlatList
        data={emojis}
        keyExtractor={(item, index) => `${item.char}-${index}`}
        numColumns={COLUMNS}
        keyboardShouldPersistTaps="handled"
        style={styles.grid}
        ListEmptyComponent={
          <Text style={[styles.empty, {color: colors.fgFaint}]}>No emoji found.</Text>
        }
        renderItem={({item}) => (
          <Pressable style={styles.cell} onPress={() => onPick(item.char)}>
            <Text style={styles.emoji}>{item.char}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 300,
    borderTopWidth: 1,
  },
  searchRow: {
    padding: 8,
    borderBottomWidth: 1,
  },
  search: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 14,
  },
  tabs: {
    flexDirection: 'row',
    borderBottomWidth: 1,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 7,
  },
  tabIcon: {
    fontSize: 20,
  },
  grid: {
    flex: 1,
    paddingHorizontal: 4,
  },
  cell: {
    flex: 1 / COLUMNS,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
  },
  emoji: {
    fontSize: 26,
  },
  empty: {
    textAlign: 'center',
    padding: 20,
    fontSize: 14,
  },
});
