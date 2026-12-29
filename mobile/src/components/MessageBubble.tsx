import React from 'react';
import {Linking, Pressable, StyleSheet, Text, View} from 'react-native';
import {linePrefix} from '@shared/console';
import {messagePreview} from '@shared/files';
import {analyzeEmoji, parseFormatting, parseMessageContent, type TextSpan} from '@shared/messageText';
import {STATUS, type LineStyle, type Message} from '@shared/types';
import {FONT_MONO, TERMINAL, type ThemeColors} from '../theme/theme';
import {formatTime} from '../lib/format';
import {MessageTicks} from './MessageTicks';

interface Props {
  colors: ThemeColors;
  message: Message;
  userName: string;
  peerName: string;
  /** How a line of the terminal view starts. */
  lineStyle: LineStyle;
  query: string;
  flash: boolean;
  resolveOriginal: (id: string) => Message | undefined;
  onMenu: (message: Message) => void;
  /** An empty emoji takes the reaction back. */
  onReact: (message: Message, emoji: string) => void;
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

/** Runs of text that flow together; a code block is a part of its own. */
function splitBlocks(spans: TextSpan[]): TextSpan[][] {
  const parts: TextSpan[][] = [];
  for (const span of spans) {
    if (!span.text) continue;
    const last = parts[parts.length - 1];
    if (!last || span.block || last[0].block) parts.push([span]);
    else last.push(span);
  }
  return parts;
}

export function MessageBubble({
  colors,
  message,
  userName,
  peerName,
  lineStyle,
  query,
  flash,
  resolveOriginal,
  onMenu,
  onReact,
  onJumpToMessage,
}: Props) {
  const isOut = message.direction === 'out';
  const {replyToId, body} = parseMessageContent(message.content);
  const emoji = analyzeEmoji(body);
  const emojiOnly = !message.deleted && emoji.emojiOnly && emoji.count <= 6;

  const linkColor = isOut ? colors.linkOut : colors.tickRead;
  const metaColor = isOut && !emojiOnly ? colors.bubbleOutDim : colors.fgFaint;
  const codeBackground = colors.terminal ? '#151d27' : 'rgba(0, 0, 0, 0.16)';
  const textStyle = {
    color: isOut ? colors.bubbleOutFg : colors.bubbleInFg,
    fontFamily: colors.font,
    fontSize: 15 * colors.scale,
    lineHeight: 20 * colors.scale,
  };

  // Reply quote (if this message answers another).
  let quote: {name: string; text: string; available: boolean} | null = null;
  if (replyToId) {
    const original = resolveOriginal(replyToId);
    if (original) {
      quote = {
        name: original.direction === 'out' ? 'You' : peerName,
        text: original.deleted ? 'Message deleted' : messagePreview(original.content),
        available: true,
      };
    } else {
      quote = {name: '', text: 'Original message unavailable', available: false};
    }
  }

  const time = [
    message.pinned && 'pinned',
    message.starred && '★',
    message.edited && !message.deleted && 'edited',
    // The other two show the time at the start of the line.
    (!colors.terminal || lineStyle === 'path') && formatTime(message.timestamp),
  ]
    .filter(Boolean)
    .join('  ');
  const hasTicks = isOut && !message.deleted;

  // In the terminal view the time just follows the text.
  const status = message.status ?? STATUS.PENDING;
  const ticks = hasTicks && <MessageTicks status={status} color={metaColor} readColor={colors.tickRead} />;
  const inlineMeta = (
    <Text style={[styles.time, {color: metaColor}]}>
      {`   ${time}`}
      {hasTicks && ' '}
      {ticks}
    </Text>
  );

  // The time lies in the corner. Invisible text of the same width at the end of
  // the message keeps the place free, so it sits beside a short last line.
  const spacer = colors.terminal ? (
    inlineMeta
  ) : (
    <Text style={styles.spacer}>
      {`   ${time}${hasTicks ? '  ' + '✓'.repeat(Math.max(1, message.status)) : ''}`.replace(/ /g, '\u00a0')}
    </Text>
  );
  const author = colors.terminal && (
    <Text style={{color: isOut ? colors.accent : TERMINAL.cyan}}>
      {linePrefix(lineStyle, isOut ? userName : peerName, message.timestamp)}
    </Text>
  );

  const renderSpan = (span: TextSpan, key: number) => {
    const {href} = span;
    return (
      <Text
        key={key}
        style={[
          span.bold && styles.bold,
          span.italic && styles.italic,
          span.code && {fontFamily: FONT_MONO, backgroundColor: codeBackground},
          href ? {color: linkColor, textDecorationLine: 'underline'} : null,
        ]}
        onPress={href ? () => void Linking.openURL(href).catch(() => undefined) : undefined}>
        {highlight(span.text, query, `s${key}`)}
      </Text>
    );
  };

  const renderBody = () => {
    if (message.deleted) {
      return (
        <Text style={[textStyle, styles.deleted]}>
          {author}Message deleted{spacer}
        </Text>
      );
    }
    if (emojiOnly) {
      const size = (colors.terminal ? 24 : emojiFontSize(emoji.count)) * colors.scale;
      return (
        <Text style={textStyle}>
          {author}
          <Text style={{fontSize: size, lineHeight: size * 1.2}}>{body}</Text>
          {colors.terminal && inlineMeta}
        </Text>
      );
    }
    const parts = splitBlocks(parseFormatting(body));
    return parts.map((part, i) =>
      part[0].block ? (
        <React.Fragment key={i}>
          {i === 0 && author && <Text style={textStyle}>{author}</Text>}
          <View style={[styles.block, {backgroundColor: codeBackground}]}>
            <Text style={[textStyle, {fontFamily: FONT_MONO, fontSize: textStyle.fontSize * 0.88}]}>
              {highlight(part[0].text, query, `b${i}`)}
            </Text>
          </View>
          {i === parts.length - 1 &&
            (colors.terminal ? inlineMeta : <Text style={styles.metaLine}> </Text>)}
        </React.Fragment>
      ) : (
        <Text key={i} style={textStyle}>
          {i === 0 && author}
          {part.map(renderSpan)}
          {i === parts.length - 1 && spacer}
        </Text>
      ),
    );
  };

  const {myReaction: mine, peerReaction: theirs} = message;
  const chip = (emojiChar: string, own: boolean, text: string) => (
    <Pressable
      hitSlop={6}
      onPress={() => onReact(message, own ? '' : emojiChar)}
      style={[
        styles.chip,
        {backgroundColor: colors.bgElevated, borderColor: own ? colors.accent : colors.border},
      ]}>
      <Text style={[styles.chipText, {color: colors.fg}]}>{text}</Text>
    </Pressable>
  );

  return (
    <View style={[styles.row, isOut && !colors.terminal ? styles.rowOut : styles.rowIn]}>
      <View style={[styles.column, colors.terminal && styles.columnWide]}>
        <Pressable
          onLongPress={() => onMenu(message)}
          delayLongPress={250}
          style={[
            styles.bubble,
            emojiOnly || colors.terminal
              ? styles.bubblePlain
              : {backgroundColor: isOut ? colors.bubbleOut : colors.bubbleIn},
            isOut ? styles.bubbleOut : styles.bubbleIn,
            flash && {borderColor: colors.accent, borderWidth: 2},
          ]}>
          {quote && (
            <Pressable
              disabled={!quote.available}
              onPress={() => quote?.available && onJumpToMessage(replyToId!)}
              style={[
                styles.quote,
                {borderLeftColor: colors.accent},
                !colors.terminal && {backgroundColor: 'rgba(0,0,0,0.16)'},
              ]}>
              {quote.name.length > 0 && (
                <Text style={[styles.quoteName, {color: isOut ? colors.linkOut : colors.accent}]}>{quote.name}</Text>
              )}
              <Text style={[styles.quoteText, {color: metaColor}]} numberOfLines={1}>
                {quote.text}
              </Text>
            </Pressable>
          )}

          {renderBody()}

          {!colors.terminal && (
            <View style={emojiOnly ? styles.meta : [styles.meta, styles.metaCorner]}>
              <Text style={[styles.time, {color: metaColor}]}>{time}</Text>
              {ticks}
            </View>
          )}
        </Pressable>

        {(mine || theirs) && (
          <View style={[styles.reactions, isOut && !colors.terminal && styles.reactionsOut]}>
            {mine && mine === theirs ? (
              chip(mine, true, `${mine} 2`)
            ) : (
              <>
                {theirs && chip(theirs, false, theirs)}
                {mine && chip(mine, true, mine)}
              </>
            )}
          </View>
        )}
      </View>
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
  column: {maxWidth: '82%'},
  columnWide: {maxWidth: '100%'},
  bubble: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingTop: 7,
    paddingBottom: 6,
  },
  bubbleIn: {borderTopLeftRadius: 3},
  bubbleOut: {borderTopRightRadius: 3},
  bubblePlain: {
    backgroundColor: 'transparent',
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  bold: {fontWeight: '700'},
  italic: {fontStyle: 'italic'},
  deleted: {
    fontStyle: 'italic',
    opacity: 0.7,
  },
  block: {
    borderRadius: 6,
    paddingHorizontal: 9,
    paddingVertical: 7,
    marginVertical: 4,
  },
  /** Room for the time below a code block. */
  metaLine: {
    fontSize: 11,
  },
  spacer: {
    fontSize: 11,
    color: 'transparent',
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 5,
  },
  metaCorner: {
    position: 'absolute',
    right: 9,
    bottom: 5,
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
  reactions: {
    flexDirection: 'row',
    gap: 4,
    marginTop: -5,
    marginLeft: 8,
  },
  reactionsOut: {
    alignSelf: 'flex-end',
    marginRight: 8,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  chipText: {
    fontSize: 13,
  },
});
