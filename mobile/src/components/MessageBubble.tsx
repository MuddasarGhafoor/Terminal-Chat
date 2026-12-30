// One message: quoted original, text, reactions, time and ticks, like
// desktop/src/components/MessageBubble.tsx. It is a bubble or, in the terminal view, a line
// with who wrote it, the buttons and the marks, and everything else below. Holding it opens
// its menu. Memoized, so a new message or tick redraws one message and not the chat.

import React, {memo, useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, View, type TextStyle, type ViewInstance} from 'react-native';
import {ChevronDown, Pencil, Pin, Reply, SmilePlus, Star, type LucideIcon} from 'lucide-react-native';
import {clockTime} from '@shared/console';
import {liveUntil, messagePreview, parseLocation} from '@shared/files';
import type {FileAction} from '@shared/fileStatus';
import {analyzeEmoji, parseFormatting, parseMessageContent, type TextSpan} from '@shared/messageText';
import type {Look, Message, Part} from '@shared/types';

import {FONT_MONO, REACTED, SEARCH_HIT, useColors, type ThemeColors} from '../theme/theme';
import {CodeBlock} from './CodeBlock';
import {FileMessage, LiveLocation, LocationMessage} from './FileMessage';
import {LineEnd, LineStart} from './LineStart';
import {LongText} from './LongText';
import {MessageTicks} from './MessageTicks';

export interface BubbleActions {
  onMenu: (message: Message) => void;
  onReply: (message: Message) => void;
  /** Show the reactions to choose from at this button. */
  onReactions: (message: Message, button: ViewInstance) => void;
  onReact: (message: Message, emoji: string) => void;
  /** Show the quoted original in the chat. */
  onJumpToMessage: (id: string) => void;
  onOpenLink: (url: string) => void;
  onFile: (message: Message, action: FileAction) => void;
  /** Open the map of a live location. */
  onLive: (message: Message) => void;
}

interface Props extends BubbleActions {
  message: Message;
  /** The quoted message; undefined while it is looked up, null when gone. */
  original: Message | null | undefined;
  searchQuery: string;
  userName: string;
  peerName: string;
  look: Look;
  /** The search is at this message. */
  match: boolean;
  /** Highlighted for a moment, because somebody jumped to it. */
  flash: boolean;
}

/** Split a text into marked and plain parts for the search. */
function highlight(text: string, query: string): React.ReactNode {
  const needle = query.trim().toLowerCase();
  const lower = text.toLowerCase();
  if (!needle || !lower.includes(needle)) return text;
  const parts: React.ReactNode[] = [];
  let index = 0;
  for (let found = lower.indexOf(needle); found !== -1; found = lower.indexOf(needle, index)) {
    parts.push(
      text.slice(index, found),
      <Text key={found} style={SEARCH_HIT}>
        {text.slice(found, found + needle.length)}
      </Text>,
    );
    index = found + needle.length;
  }
  parts.push(text.slice(index));
  return parts;
}

function Spans({spans, query, link, onOpenLink}: {
  spans: TextSpan[];
  query: string;
  link: string;
  onOpenLink: (url: string) => void;
}) {
  const colors = useColors();
  return spans.map((span, i) => {
    const node = highlight(span.text, query);
    const style: TextStyle = {
      ...(span.bold && {fontWeight: '700'}),
      ...(span.italic && {fontStyle: 'italic'}),
      ...(span.code && {fontFamily: FONT_MONO, backgroundColor: colors.codeBg}),
      ...(span.href && {color: link, textDecorationLine: 'underline'}),
    };
    if (!Object.keys(style).length) return <React.Fragment key={i}>{node}</React.Fragment>;
    return (
      <Text key={i} style={style} onPress={span.href ? () => onOpenLink(span.href!) : undefined}>
        {node}
      </Text>
    );
  });
}

/** Formatting, links and marked search matches. A block of code and the texts around it
    are shortened on their own, so none is cut in the middle. */
function Body({body, query, style, onOpenLink}: {
  body: string;
  query: string;
  style: TextStyle;
  onOpenLink: (url: string) => void;
}) {
  const colors = useColors();
  const link = colors.terminal ? colors.tickRead : colors.linkOut;
  const parts: React.ReactNode[] = [];
  let run: TextSpan[] = [];
  const endRun = () => {
    if (!run.length) return;
    const spans = run;
    const text = spans.map(span => span.text).join('');
    parts.push(
      <LongText
        key={parts.length}
        text={text}
        whole={spans.some(span => typeof highlight(span.text, query) !== 'string')}
        style={style}>
        <Spans spans={spans} query={query} link={link} onOpenLink={onOpenLink} />
      </LongText>,
    );
    run = [];
  };
  for (const span of parseFormatting(body)) {
    if (!span.block) {
      run.push(span);
      continue;
    }
    endRun();
    const node = highlight(span.text, query);
    parts.push(
      <CodeBlock key={parts.length} code={span.text} lang={span.lang}>
        {typeof node === 'string' ? undefined : node}
      </CodeBlock>,
    );
  }
  endRun();
  return parts;
}

const EMOJI_SIZES = [0, 46, 40, 34, 26, 26, 26];

const quoteText = (original: Message | null | undefined) =>
  original === undefined
    ? '…'
    : original === null
      ? 'Original message unavailable'
      : original.deleted
        ? 'Message deleted'
        : messagePreview(original.content);

const authorColor = (message: Message, colors: ThemeColors) => (message.direction === 'out' ? colors.accent : colors.peer);

/** Reactions of both people; the same emoji twice becomes one with a count. */
function Reactions({message, onReact}: {message: Message; onReact: BubbleActions['onReact']}) {
  const colors = useColors();
  const {myReaction: mine, peerReaction: theirs} = message;
  const both = mine === theirs;
  const chip = (emoji: string, own: boolean, text: string) => (
    <Pressable
      style={[styles.chip, {backgroundColor: colors.bgElevated, borderColor: own ? colors.accent : colors.line}]}
      onPress={() => onReact(message, own ? '' : emoji)}
      hitSlop={6}>
      <Text style={{fontSize: 13.5 * colors.scale, color: colors.fg}}>{text}</Text>
    </Pressable>
  );
  return (
    <View style={styles.chips}>
      {both && mine && chip(mine, true, `${mine} 2`)}
      {!both && theirs && chip(theirs, false, theirs)}
      {!both && mine && chip(mine, true, mine)}
    </View>
  );
}

/** In the terminal view the reactions are one word below the text. A tap shows them, and
    a way to take yours back. */
function Reacted({message, peerName, onReact}: {message: Message; peerName: string; onReact: BubbleActions['onReact']}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const {myReaction: mine, peerReaction: theirs} = message;
  const list =
    mine === theirs
      ? [{emoji: mine, who: `You and ${peerName}`}]
      : [
          {emoji: theirs, who: peerName},
          {emoji: mine, who: 'You'},
        ].filter(({emoji}) => emoji);
  const font = {fontFamily: colors.font, fontSize: 12 * colors.scale, lineHeight: 20 * colors.scale};
  return (
    <View style={styles.reacted}>
      <Pressable onPress={() => setOpen(!open)} hitSlop={8} accessibilityRole="button">
        <Text style={[font, {color: REACTED}]}>[reacted]</Text>
      </Pressable>
      {open &&
        list.map(({emoji, who}) => (
          <Text key={who} style={[font, {color: colors.fg}]}>
            {emoji} {who}
          </Text>
        ))}
      {open && mine && (
        <Pressable onPress={() => onReact(message, '')} hitSlop={8} accessibilityRole="button">
          <Text style={[font, {color: colors.fgDim}]}>[remove yours]</Text>
        </Pressable>
      )}
    </View>
  );
}

/** A button in the line above a message. */
function LineButton({label, Icon, onPress}: {label: string; Icon: LucideIcon; onPress: (button: ViewInstance) => void}) {
  const colors = useColors();
  const ref = useRef<ViewInstance>(null);
  return (
    <Pressable
      ref={ref}
      style={({pressed}) => [styles.lineButton, {width: 27 * colors.scale}, pressed && {backgroundColor: colors.border}]}
      // As high as a finger, and no wider than its column.
      hitSlop={{top: 8, bottom: 8}}
      onPress={() => ref.current && onPress(ref.current)}
      accessibilityRole="button"
      accessibilityLabel={label}>
      <Icon size={15 * colors.scale} color={colors.fgDim} />
    </Pressable>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  original,
  searchQuery,
  userName,
  peerName,
  look,
  match,
  flash,
  onMenu,
  onReply,
  onReactions,
  onReact,
  onJumpToMessage,
  onOpenLink,
  onFile,
  onLive,
}: Props) {
  const colors = useColors();
  const {terminal, scale} = colors;
  const {replyToId, body, file} = parseMessageContent(message.content);
  const emoji = message.deleted || file ? {emojiOnly: false, count: 0} : analyzeEmoji(body);
  const big = !terminal && emoji.emojiOnly && emoji.count <= 6;
  const location = parseLocation(body);
  const live = liveUntil(message);
  const out = message.direction === 'out';
  const shows = (part: Part) => !look.hidden.includes(part);
  const hasReactions = shows('reactions') && Boolean(message.myReaction || message.peerReaction);
  // Ending a live location is no edit that anyone has to know about.
  const edited = message.edited && !message.deleted && live === null;

  const font: TextStyle = terminal
    ? {fontFamily: FONT_MONO, fontSize: 13.5 * scale, lineHeight: 20 * scale, color: colors.fg}
    : {fontSize: 15 * scale, lineHeight: 21 * scale, color: out ? colors.bubbleOutFg : colors.bubbleInFg};

  const content = message.deleted ? (
      <Text style={[font, {fontStyle: 'italic', color: colors.fgDim}]}>Message deleted</Text>
    ) : file ? (
      <FileMessage
        message={message}
        file={file}
        name={body}
        label={highlight(body, searchQuery)}
        peerName={peerName}
        onFile={onFile}
      />
    ) : live !== null ? (
      <LiveLocation until={live} clock={look.clock} onOpen={() => onLive(message)} />
    ) : location ? (
      <LocationMessage place={location.place} onOpen={() => onOpenLink(location.url)} />
    ) : big ? (
      <Text style={{fontSize: EMOJI_SIZES[emoji.count] * scale, lineHeight: EMOJI_SIZES[emoji.count] * scale * 1.25}}>
        {body}
      </Text>
    ) : (
      <Body body={body} query={searchQuery} style={font} onOpenLink={onOpenLink} />
    );

  const holds = {onLongPress: () => onMenu(message), delayLongPress: 300};
  const marked = flash ? `${colors.accent}4d` : match ? `${colors.accent}26` : undefined;

  if (terminal) {
    const icon = {size: 13 * scale, color: colors.fgDim};
    return (
      <Pressable {...holds} style={[styles.line, marked !== undefined && {backgroundColor: marked}]}>
        <View style={styles.head}>
          <Text style={[font, styles.name]} numberOfLines={1}>
            <LineStart name={out ? userName : peerName} mine={out} look={look} message={message} />
          </Text>
          {!message.deleted && (
            <>
              <LineButton label="Reply" Icon={Reply} onPress={() => onReply(message)} />
              <LineButton label="React" Icon={SmilePlus} onPress={button => onReactions(message, button)} />
            </>
          )}
          <LineButton label="More" Icon={ChevronDown} onPress={() => onMenu(message)} />
          {/* The marks have a column of their own, with room for all three. */}
          {shows('marks') && (
            <View style={[styles.marks, {width: 54 * scale}]}>
              {message.starred && <Star {...icon} fill={colors.fgDim} accessibilityLabel="Starred" />}
              {message.pinned && <Pin {...icon} accessibilityLabel="Pinned" />}
              {edited && <Pencil {...icon} accessibilityLabel="Edited" />}
            </View>
          )}
          <LineEnd look={look} message={message} style={[font, styles.end]} />
        </View>
        {replyToId && (
          <Text
            style={[font, {color: colors.fgDim}]}
            numberOfLines={1}
            onPress={original ? () => onJumpToMessage(replyToId) : undefined}>
            {'│ '}
            {original && (
              <Text style={{color: authorColor(original, colors)}}>
                {original.direction === 'out' ? 'You' : peerName}{' '}
              </Text>
            )}
            {quoteText(original)}
          </Text>
        )}
        {content}
        {hasReactions && <Reacted message={message} peerName={peerName} onReact={onReact} />}
      </Pressable>
    );
  }

  const metaColor = big ? colors.fgDim : out ? colors.bubbleOutDim : colors.fgFaint;
  const meta: TextStyle = {fontSize: 11 * scale, color: metaColor};
  const marks = shows('marks') && (
    <>
      {message.pinned && <Pin size={11 * scale} color={metaColor} accessibilityLabel="Pinned" />}
      {message.starred && <Star size={11 * scale} color={metaColor} fill={metaColor} accessibilityLabel="Starred" />}
      {edited && <Text style={meta}>edited</Text>}
    </>
  );
  return (
    <Pressable
      {...holds}
      style={[styles.row, out ? styles.rowOut : styles.rowIn, marked !== undefined && {backgroundColor: marked}]}>
      <View
        style={[
          styles.bubble,
          big ? styles.bubbleBig : {backgroundColor: out ? colors.bubbleOut : colors.bubbleIn},
          out ? styles.bubbleOut : styles.bubbleIn,
        ]}>
        {replyToId && (
          <Pressable
            style={[styles.quote, {borderLeftColor: original ? authorColor(original, colors) : colors.fgFaint}]}
            onPress={original ? () => onJumpToMessage(replyToId) : undefined}>
            {original && (
              <Text style={{color: authorColor(original, colors), fontSize: 12.5 * scale, fontWeight: '600'}}>
                {original.direction === 'out' ? 'You' : peerName}
              </Text>
            )}
            <Text style={{color: colors.fgDim, fontSize: 13 * scale}} numberOfLines={2}>
              {quoteText(original)}
            </Text>
          </Pressable>
        )}
        {content}
        <View style={styles.meta}>
          {marks}
          {shows('time') && <Text style={meta}>{clockTime(message.timestamp, look.clock)}</Text>}
          {out && !message.deleted && shows('ticks') && (
            <Text style={meta}>
              <MessageTicks status={message.status} tickStyle={look.tickStyle} />
            </Text>
          )}
        </View>
      </View>
      {hasReactions && <Reactions message={message} onReact={onReact} />}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  line: {paddingHorizontal: 12, paddingVertical: 4},
  head: {flexDirection: 'row', alignItems: 'center'},
  name: {flex: 1},
  lineButton: {alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center'},
  marks: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4},
  end: {marginLeft: 8},
  reacted: {flexDirection: 'row', flexWrap: 'wrap', columnGap: 12},
  row: {paddingHorizontal: 10, paddingVertical: 2},
  rowIn: {alignItems: 'flex-start'},
  rowOut: {alignItems: 'flex-end'},
  bubble: {maxWidth: '86%', paddingHorizontal: 11, paddingTop: 7, paddingBottom: 6, borderRadius: 12},
  bubbleBig: {paddingHorizontal: 4, paddingVertical: 2},
  bubbleIn: {borderTopLeftRadius: 4},
  bubbleOut: {borderTopRightRadius: 4},
  quote: {
    borderLeftWidth: 3,
    borderRadius: 5,
    backgroundColor: 'rgba(127, 127, 127, 0.16)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginBottom: 5,
  },
  meta: {flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 5, marginTop: 2},
  chips: {flexDirection: 'row', gap: 4, marginTop: -4, marginHorizontal: 8},
  chip: {borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 2},
});
