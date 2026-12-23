import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {STATUS, type MessageStatus} from '@shared/types';

interface Props {
  status: MessageStatus;
  /** Default (non-read) tick colour, from the bubble meta text colour. */
  color: string;
  readColor: string;
}

function glyph(status: MessageStatus): string {
  switch (status) {
    case STATUS.PENDING:
      return '⧗';
    case STATUS.SENT:
      return '✓';
    case STATUS.DELIVERED:
      return '✓✓';
    case STATUS.READ:
      return '✓✓✓';
    default:
      return '';
  }
}

export function MessageTicks({status, color, readColor}: Props) {
  const isRead = status === STATUS.READ;
  return <Text style={[styles.ticks, {color: isRead ? readColor : color}]}>{glyph(status)}</Text>;
}

const styles = StyleSheet.create({
  ticks: {
    fontSize: 11,
    letterSpacing: -1,
  },
});
