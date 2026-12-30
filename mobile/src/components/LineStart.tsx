// What a line of the terminal view starts with:
//   ● 05:44 AM|alpha\
// The same as in desktop/src/components/LineStart.tsx, but the text begins below it,
// because a phone is narrow.

import {Text, type StyleProp, type TextStyle} from 'react-native';
import {clockTime} from '@shared/console';
import {STATUS, type Clock, type Look, type Message, type Part} from '@shared/types';

import {useColors} from '../theme/theme';
import {MessageTicks} from './MessageTicks';

/** Spaces that do not break a line. */
const NBSP = '\u00a0';
const AFTER_TIME = '|';
const END = '\\';

export type LineLook = Pick<Look, 'clock' | 'hidden' | 'atRight'>;

const has = ({hidden, atRight}: LineLook, part: Part, side: 'left' | 'right') =>
  !hidden.includes(part) && atRight.includes(part) === (side === 'right');

/** All are equally long: "05:44 AM". */
const timeOf = (message: Message, clock: Clock) =>
  clockTime(message.timestamp, clock)
    .padStart(clock === '12' ? 8 : 5, '0')
    .replace(' ', NBSP);

/** How far your message is; one that came in is always blue. */
const Dot = ({message}: {message: Message}) =>
  message.direction === 'out' ? (
    <MessageTicks status={message.status} tickStyle="dots" />
  ) : (
    <MessageTicks status={STATUS.READ} tickStyle="dots" label="Received" />
  );

interface Props {
  name: string;
  /** Of the person at this device. */
  mine: boolean;
  look: LineLook;
  /** None for the line that is being typed. */
  message?: Message;
}

export function LineStart({name, mine, look, message}: Props) {
  const colors = useColors();
  return (
    <Text style={{color: mine ? colors.accent : colors.peer}}>
      {message && (
        <Text style={{color: colors.fgFaint}}>
          {has(look, 'ticks', 'left') && (
            <>
              <Dot message={message} />
              {NBSP}
            </>
          )}
          {has(look, 'time', 'left') && timeOf(message, look.clock) + AFTER_TIME}
        </Text>
      )}
      {name}
      <Text style={{color: colors.fgFaint}}>{END}</Text>
    </Text>
  );
}

/** Time and dot at the right edge, when they are there. */
export function LineEnd({look, message, style}: {look: LineLook; message: Message; style: StyleProp<TextStyle>}) {
  const colors = useColors();
  const time = has(look, 'time', 'right');
  const dot = has(look, 'ticks', 'right');
  if (!time && !dot) return null;
  return (
    <Text style={[style, {color: colors.fgFaint}]}>
      {time && timeOf(message, look.clock)}
      {time && dot && NBSP}
      {dot && <Dot message={message} />}
    </Text>
  );
}
