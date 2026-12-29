// Code in colours.

import {Text} from 'react-native';
import type {CodeToken} from '@shared/highlight';

import {useColors} from '../theme/theme';

export function CodeText({tokens}: {tokens: readonly CodeToken[]}) {
  const colors = useColors();
  const color = {
    keyword: colors.codeKeyword,
    string: colors.codeString,
    number: colors.codeNumber,
    comment: colors.codeComment,
    fence: colors.codeComment,
  };
  return tokens.map(({text, kind}, i) =>
    kind === 'plain' ? (
      text
    ) : (
      <Text key={i} style={{color: color[kind]}}>
        {text}
      </Text>
    ),
  );
}
