// How far a message has come, as ticks or as one dot in three colours, the same as in
// desktop/src/components/MessageTicks.tsx.

import {Text} from 'react-native';
import {STATUS, type MessageStatus, type TickStyle} from '@shared/types';

import {useColors} from '../theme/theme';

const LABELS = {
  [STATUS.PENDING]: 'Sending',
  [STATUS.SENT]: 'Sent (offline)',
  [STATUS.DELIVERED]: 'Delivered (terminal open)',
  [STATUS.READ]: 'Read (in chat)',
} as const;

interface Props {
  status: MessageStatus;
  tickStyle: TickStyle;
  /** What it means, when it is not about an outgoing message. */
  label?: string;
}

export function MessageTicks({status, tickStyle, label = LABELS[status]}: Props) {
  const colors = useColors();
  if (tickStyle === 'dots') {
    const color = {
      [STATUS.PENDING]: colors.fgDim,
      [STATUS.SENT]: colors.tickSent,
      [STATUS.DELIVERED]: colors.tickDelivered,
      [STATUS.READ]: colors.tickRead,
    }[status];
    return (
      <Text style={{color}} accessibilityLabel={label}>
        {status === STATUS.PENDING ? '○' : '●'}
      </Text>
    );
  }
  return (
    <Text style={status === STATUS.READ && {color: colors.tickRead}} accessibilityLabel={label}>
      {status === STATUS.PENDING ? '🕔' : '✓'.repeat(status)}
    </Text>
  );
}
