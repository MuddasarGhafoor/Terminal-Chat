// Settings: the view, what is shown beside the messages, clock, accent colour and text
// size. The terminal view and the bubble views each keep their own.

import {Pressable, Text, View} from 'react-native';
import {clockTime} from '@shared/console';
import {
  ACCENTS,
  CLOCKS,
  PARTS,
  STATUS,
  TEXT_SIZES,
  THEMES,
  TICK_STYLES,
  type Look,
  type Part,
  type TextSize,
  type Theme,
} from '@shared/types';

import {accentColor, useColors} from '../theme/theme';
import {MessageTicks} from './MessageTicks';
import {CheckBox, Choice, Group, Row} from './ui';

const THEME_NAMES: Record<Theme, string> = {terminal: 'Terminal', dark: 'Bubbles, dark', light: 'Bubbles, light'};
const SIZE_NAMES: Record<TextSize, string> = {small: 'Small', normal: 'Normal', large: 'Large', huge: 'Very large'};
const PART_NAMES: Record<Part, string> = {
  time: 'Time',
  ticks: 'Ticks',
  reactions: 'Reactions',
  marks: 'Edited, pin and star',
};

export function SettingsAppearance({look, onChange}: {look: Look; onChange: (look: Look) => void}) {
  const colors = useColors();
  const {hidden} = look;
  const terminal = look.theme === 'terminal';
  const partName = (part: Part) => (part === 'ticks' && terminal ? 'Dot' : PART_NAMES[part]);
  /** The parts with one more, or one less. */
  const change = (parts: readonly Part[], part: Part, add: boolean) =>
    PARTS.filter(p => (p === part ? add : parts.includes(p)));
  return (
    <>
      <Group title="View">
        <Row
          stacked
          label="How the chat looks"
          hint={
            terminal
              ? 'What you set below is only for the terminal view. The bubbles have their own settings.'
              : 'What you set below is only for the bubbles, dark and light. The terminal view has its own settings.'
          }>
          {THEMES.map(theme => (
            <Choice
              key={theme}
              label={THEME_NAMES[theme]}
              chosen={theme === look.theme}
              onPress={() => onChange({...look, theme})}
            />
          ))}
        </Row>
      </Group>
      <Group title="With every message">
        <Row stacked label="Show">
          <CheckBox label="All" checked={!hidden.length} onChange={all => onChange({...look, hidden: all ? [] : PARTS})} />
          {PARTS.map(part => (
            <CheckBox
              key={part}
              label={partName(part)}
              checked={!hidden.includes(part)}
              onChange={shown => onChange({...look, hidden: change(hidden, part, !shown)})}
            />
          ))}
        </Row>
        {/* A line of the terminal view always has a dot. */}
        {terminal ? (
          <Row stacked label="At the right edge" hint="Instead of before the name.">
            {(['time', 'ticks'] as const).map(part => (
              <CheckBox
                key={part}
                label={partName(part)}
                checked={look.atRight.includes(part)}
                onChange={right => onChange({...look, atRight: change(look.atRight, part, right)})}
              />
            ))}
          </Row>
        ) : (
          <Row stacked label="Ticks" hint="Sent, arrived, and read.">
            {TICK_STYLES.map(tickStyle => (
              <Choice
                key={tickStyle}
                label={tickStyle === 'dots' ? 'Dots' : 'Ticks'}
                chosen={tickStyle === look.tickStyle}
                onPress={() => onChange({...look, tickStyle})}>
                <Text style={{color: colors.fgDim, fontSize: 13}}>
                  {[STATUS.SENT, STATUS.DELIVERED, STATUS.READ].map(status => (
                    <Text key={status}>
                      <MessageTicks status={status} tickStyle={tickStyle} />{' '}
                    </Text>
                  ))}
                </Text>
              </Choice>
            ))}
          </Row>
        )}
        <Row stacked label="Clock">
          {CLOCKS.map(clock => (
            <Choice
              key={clock}
              label={clockTime(new Date().setHours(18, 6), clock)}
              chosen={clock === look.clock}
              onPress={() => onChange({...look, clock})}
            />
          ))}
        </Row>
      </Group>
      <Group title="Colour and size">
        <Row stacked label="Accent colour">
          {ACCENTS.map(accent => (
            <Pressable
              key={accent}
              onPress={() => onChange({...look, accent})}
              accessibilityRole="radio"
              accessibilityState={{checked: accent === look.accent}}
              accessibilityLabel={accent}
              style={{
                width: 40,
                height: 40,
                padding: 4,
                borderWidth: 2,
                borderRadius: colors.terminal ? 0 : 20,
                borderColor: accent === look.accent ? colors.fg : 'transparent',
              }}>
              <View
                style={{
                  flex: 1,
                  borderRadius: colors.terminal ? 0 : 14,
                  backgroundColor: accentColor(look.theme, accent),
                }}
              />
            </Pressable>
          ))}
        </Row>
        <Row stacked label="Text size">
          {(Object.keys(TEXT_SIZES) as TextSize[]).map(size => (
            <Choice
              key={size}
              label={SIZE_NAMES[size]}
              chosen={size === look.textSize}
              onPress={() => onChange({...look, textSize: size})}>
              <Text style={{color: colors.fg, fontFamily: colors.font, fontSize: 15 * TEXT_SIZES[size]}}>Aa</Text>
            </Choice>
          ))}
        </Row>
      </Group>
    </>
  );
}
