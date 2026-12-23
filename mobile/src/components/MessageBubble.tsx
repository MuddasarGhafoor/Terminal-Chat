import React from 'react';
import {Linking, Pressable, StyleSheet, Text, View} from 'react-native';
import {analyzeEmoji, parseMessageContent, replyPreview, tokenizeLinks} from '@shared/messageText';
import type {Message} from '@shared/types';
import type {ThemeColors} from '../theme/theme';
import {formatTime} from '../lib/format';
import {MessageTicks} from './MessageTicks';

interface Props {
  colors: ThemeColors;
  message: Message;
  peerName: string;
  query: string;
  flash: boolean;
  resolveOriginal: (id: string) => Message | undefined;
  onMenu: (message: Message) => void;
  onJumpToMessage: (id: string) => void;
}

function emojiFontSize(count: number): number {
  if (count <= 1) return 44;
  if (count === 2) return 38;
  if (count === 3) return 32;
  return 26;
}

/** Split text into plain/highlighted <Text> runs for search matches. */
function highlight(text: string, query: string, keyBase: string): React.ReactNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [text];
  const lower = text.toLowerCase();
  const parts: React.ReactNode[] = [];
  let index = 0;
  let key = 0;
  for (;;) {
    const found = lower.indexOf(q, index);
    if (found === -1) {
      parts.push(text.slice(index));
      break;
    }
    if (found > index) parts.push(text.slice(index, found));
    parts.push(
      <Text key={`${keyBase}-${key++}`} style={styles.highlight}>
        {text.slice(found, found + q.length)}
      </Text>,
    );
    index = found + q.length;
  }
  return parts;
}

export function MessageBubble({
  colors,
  message,
  peerName,
  query,
  flash,
  resolveOriginal,
  onMenu,
  onJumpToMessage,
}: Props) {
  const isOut = message.direction === 'out';
  const {replyToId, body} = parseMessageContent(message.content);
  const emoji = analyzeEmoji(body);
  const emojiOnly = !message.deleted && emoji.emojiOnly && emoji.count <= 6;

  const linkColor = isOut ? colors.linkOut : colors.tickRead;
  const bubbleColor = isOut ? colors.bubbleOut : colors.bubbleIn;
  const textColor = isOut ? colors.bubbleOutFg : colors.bubbleInFg;
  const metaColor = colors.fgFaint;

  // Reply quote (if this message answers another).
  let quote: {name: string; text: string; available: boolean} | null = null;
  if (replyToId) {
    const original = resolveOriginal(replyToId);
    if (original) {
      quote = {
        name: original.direction === 'out' ? 'You' : peerName,
        text: original.deleted ? 'Message deleted' : replyPreview(parseMessageContent(original.content).body),
        available: true,
      };
    } else {
      quote = {name: '', text: 'Original message unavailable', available: false};
    }
  }

  const renderBody = () => {
    if (message.deleted) {
      return <Text style={[styles.bodyText, styles.deleted, {color: textColor}]}>Message deleted</Text>;
    }
    if (emojiOnly) {
      return <Text style={{fontSize: emojiFontSize(emoji.count), lineHeight: emojiFontSize(emoji.count) * 1.15}}>{body}</Text>;
    }
    const tokens = tokenizeLinks(body);
    return (
      <Text style={[styles.bodyText, {color: textColor}]}>
        {tokens.map((tok, i) =>
          tok.type === 'link' ? (
            <Text
              key={i}
              style={{color: linkColor, textDecorationLine: 'underline'}}
              onPress={() => Linking.openURL(tok.href ?? tok.value).catch(() => undefined)}>
              {highlight(tok.value, query, `l${i}`)}
            </Text>
          ) : (
            <Text key={i}>{highlight(tok.value, query, `t${i}`)}</Text>
          ),
        )}
      </Text>
    );
  };

  return (
    <View style={[styles.row, isOut ? styles.rowOut : styles.rowIn]}>
      <Pressable
        onLongPress={() => onMenu(message)}
        delayLongPress={250}
        style={[
          styles.bubble,
          emojiOnly
            ? styles.bubbleEmoji
            : {backgroundColor: bubbleColor},
          isOut ? styles.bubbleOut : styles.bubbleIn,
          flash && {borderColor: colors.accent, borderWidth: 2},
        ]}>
        {quote && (
          <Pressable
            disabled={!quote.available}
            onPress={() => quote?.available && onJumpToMessage(replyToId!)}
            style={[styles.quote, {borderLeftColor: colors.accent, backgroundColor: 'rgba(0,0,0,0.16)'}]}>
            {quote.name.length > 0 && (
              <Text style={[styles.quoteName, {color: isOut ? colors.linkOut : colors.accent}]}>{quote.name}</Text>
            )}
            <Text style={[styles.quoteText, {color: metaColor}]} numberOfLines={1}>
              {quote.text}
            </Text>
          </Pressable>
        )}

        {renderBody()}

        <View style={styles.meta}>
          {message.edited && !message.deleted && (
            <Text style={[styles.time, {color: metaColor}]}>edited</Text>
          )}
          <Text style={[styles.time, {color: metaColor}]}>{formatTime(message.timestamp)}</Text>
          {isOut && !message.deleted && <MessageTicks status={message.status} color={metaColor} readColor={colors.tickRead} />}
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    marginVertical: 3,
    paddingHorizontal: 10,
  },
  rowOut: {justifyContent: 'flex-end'},
  rowIn: {justifyContent: 'flex-start'},
  bubble: {
    maxWidth: '82%',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingTop: 7,
    paddingBottom: 6,
  },
  bubbleIn: {borderTopLeftRadius: 3},
  bubbleOut: {borderTopRightRadius: 3},
  bubbleEmoji: {
    backgroundColor: 'transparent',
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  bodyText: {
    fontSize: 15,
    lineHeight: 20,
  },
  deleted: {
    fontStyle: 'italic',
    opacity: 0.7,
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
    marginTop: 2,
  },
  time: {
    fontSize: 11,
  },
  highlight: {
    backgroundColor: '#f2c94c',
    color: '#000000',
  },
  quote: {
    borderLeftWidth: 3,
    borderRadius: 5,
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginBottom: 4,
  },
  quoteName: {
    fontSize: 12,
    fontWeight: '600',
  },
  quoteText: {
    fontSize: 12.5,
  },
});
