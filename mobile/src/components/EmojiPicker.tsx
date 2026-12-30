// All emoji, in groups, with a search.

import {useMemo, useState} from 'react';
import {FlatList, Pressable, StyleSheet, Text, View} from 'react-native';

import {EMOJI_CATEGORIES, searchEmojis} from '../lib/emojiData';
import {useColors} from '../theme/theme';
import {useScrollBar} from './Scroll';
import {Button, Dialog, Field, Words} from './ui';

const COLUMNS = 7;

export function EmojiPicker({onPick}: {onPick: (emoji: string) => void}) {
  const colors = useColors();
  const [group, setGroup] = useState(EMOJI_CATEGORIES[0].id);
  const [query, setQuery] = useState('');
  const {props, bar} = useScrollBar();
  const searching = query.trim() !== '';
  const emojis = useMemo(
    () => (searching ? searchEmojis(query) : EMOJI_CATEGORIES.find(({id}) => id === group)!.emojis),
    [group, query, searching],
  );

  return (
    <View style={styles.picker}>
      <Field placeholder="Search emoji…" value={query} onChangeText={setQuery} />
      {!searching && (
        <View style={[styles.groups, {borderBottomColor: colors.line}]}>
          {EMOJI_CATEGORIES.map(({id, icon, label}) => (
            <Pressable
              key={id}
              onPress={() => setGroup(id)}
              accessibilityLabel={label}
              style={[styles.group, id === group && {borderBottomColor: colors.accent}]}>
              <Text style={styles.icon}>{icon}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={styles.grid}>
        <FlatList
        {...props}
        data={emojis}
        keyExtractor={(item, index) => `${item.char}-${index}`}
        numColumns={COLUMNS}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={8}
        ListEmptyComponent={<Words dim>No emoji found.</Words>}
        renderItem={({item}) => (
          <Pressable style={styles.cell} onPress={() => onPick(item.char)}>
            <Text style={styles.emoji}>{item.char}</Text>
          </Pressable>
        )}
      />
      {bar}
      </View>
    </View>
  );
}

export function EmojiDialog({title, onPick, onClose}: {title: string; onPick: (emoji: string) => void; onClose: () => void}) {
  return (
    <Dialog title={title} onClose={onClose} scrolls={false} buttons={<Button label="Cancel" onPress={onClose} />}>
      <EmojiPicker
        onPick={emoji => {
          onClose();
          onPick(emoji);
        }}
      />
    </Dialog>
  );
}

const styles = StyleSheet.create({
  picker: {height: 330},
  groups: {flexDirection: 'row', borderBottomWidth: 1, marginTop: 8},
  group: {flex: 1, alignItems: 'center', paddingVertical: 6, borderBottomWidth: 2, borderBottomColor: 'transparent'},
  icon: {fontSize: 19},
  grid: {flex: 1, marginTop: 6},
  cell: {flex: 1 / COLUMNS, alignItems: 'center', paddingVertical: 6},
  emoji: {fontSize: 25},
});
