// A button that opens a box right below it, or above it when there is more room: a list
// to choose from, or a small calendar.

import React, {useRef, useState} from 'react';
import {Keyboard, Modal, Pressable, StyleSheet, useWindowDimensions, View, type ViewInstance} from 'react-native';
import {Check, ChevronDown, ChevronLeft, ChevronRight, type LucideIcon} from 'lucide-react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {addMonths, dayLabel, dayOf, monthDays, monthLabel, monthOf, parseDay, WEEKDAYS} from '@shared/calendar';

import {useColors} from '../theme/theme';
import {Scroll} from './Scroll';
import {Words} from './ui';

const GAP = 4;
/** The least room to the edges of the screen. */
const MARGIN = 12;
const ROW = 45;
const HIGHEST = 340;

interface DropdownProps {
  label: string;
  /** What is chosen now. */
  text: string;
  disabled?: boolean;
  /** About how high the box is. */
  high: number;
  children: (close: () => void) => React.ReactNode;
}

function Dropdown({label, text, disabled = false, high, children}: DropdownProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const button = useRef<ViewInstance>(null);
  /** Where the button is while the box is open. */
  const [at, setAt] = useState<{x: number; y: number; width: number; height: number} | null>(null);
  const close = () => setAt(null);

  const open = () => {
    const show = () => button.current?.measureInWindow((x, y, width, height) => setAt({x, y, width, height}));
    if (!Keyboard.isVisible()) return show();
    // Everything moves when the keyboard goes.
    const subscription = Keyboard.addListener('keyboardDidHide', () => {
      subscription.remove();
      show();
    });
    Keyboard.dismiss();
  };

  const place = () => {
    const {x, y, width, height} = at!;
    const top = insets.top + MARGIN;
    const bottom = insets.bottom + MARGIN;
    const below = screen.height - bottom - (y + height);
    const under = below >= Math.min(high, HIGHEST) || below >= y - top;
    const left = x + width / 2 <= screen.width / 2;
    return [
      under
        ? {top: y + height + GAP, bottom}
        : {top, height: y - GAP - top, justifyContent: 'flex-end' as const},
      left
        ? {left: x, right: MARGIN, alignItems: 'flex-start' as const}
        : {left: MARGIN, right: screen.width - x - width, alignItems: 'flex-end' as const},
    ];
  };

  return (
    <>
      <Pressable
        ref={button}
        style={[
          styles.button,
          {borderColor: at ? colors.accent : colors.line, borderRadius: colors.radius, opacity: disabled ? 0.45 : 1},
        ]}
        onPress={open}
        disabled={disabled}
        accessibilityRole="combobox"
        accessibilityState={{expanded: Boolean(at)}}
        accessibilityLabel={label}
        accessibilityValue={{text}}>
        <Words style={styles.text}>{text}</Words>
        <ChevronDown size={16} color={colors.fgDim} />
      </Pressable>
      {at && (
        <Modal transparent animationType="fade" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close the list" />
          <View pointerEvents="box-none" style={[styles.place, place()]}>
            <View
              style={[
                styles.box,
                {
                  minWidth: at.width,
                  backgroundColor: colors.bgElevated,
                  borderColor: colors.line,
                  borderRadius: colors.radius,
                },
              ]}>
              {children(close)}
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

interface SelectProps<T extends string | number> {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** One of several choices. */
export function Select<T extends string | number>({label, value, options, onChange, disabled}: SelectProps<T>) {
  const colors = useColors();
  const text = options.find(([option]) => option === value)?.[1] ?? '…';
  return (
    <Dropdown label={label} text={text} disabled={disabled} high={options.length * ROW}>
      {close => (
        <Scroll>
          {options.map(([option, name], i) => (
            <Pressable
              key={option}
              style={({pressed}) => [
                styles.option,
                i > 0 && {borderTopWidth: 1, borderTopColor: colors.border},
                pressed && {backgroundColor: colors.border},
              ]}
              onPress={() => {
                close();
                if (option !== value) onChange(option);
              }}
              accessibilityRole="menuitem"
              accessibilityState={{selected: option === value}}>
              <Words style={option === value && {color: colors.accent, fontWeight: '600'}}>{name}</Words>
              <View style={styles.check}>{option === value && <Check size={17} color={colors.accent} />}</View>
            </Pressable>
          ))}
        </Scroll>
      )}
    </Dropdown>
  );
}

interface DaySelectProps {
  label: string;
  /** "2026-12-31", or empty. */
  value: string;
  /** The first and the last day that can be chosen; empty for no limit. */
  min?: string;
  max?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

/** A day, or none. */
export function DaySelect(props: DaySelectProps) {
  const {label, value, disabled, onChange} = props;
  return (
    <Dropdown label={label} text={value ? dayLabel(value) : label} disabled={disabled} high={HIGHEST}>
      {close => (
        <Calendar
          {...props}
          onChange={day => {
            close();
            onChange(day);
          }}
        />
      )}
    </Dropdown>
  );
}

function Calendar({value, min, max, onChange}: DaySelectProps) {
  const colors = useColors();
  const [month, setMonth] = useState(() => monthOf(parseDay(value) ?? parseDay(max ?? '') ?? new Date()));
  const today = dayOf(new Date());
  const turn = (by: number, label: string, Icon: LucideIcon) => (
    <Pressable style={styles.turn} onPress={() => setMonth(addMonths(month, by))} accessibilityLabel={label}>
      <Icon size={20} color={colors.fgDim} />
    </Pressable>
  );
  return (
    <View style={styles.calendar}>
      <View style={styles.head}>
        {turn(-1, 'The month before', ChevronLeft)}
        <Words style={styles.month}>{monthLabel(month)}</Words>
        {turn(1, 'The next month', ChevronRight)}
      </View>
      <View style={styles.days}>
        {WEEKDAYS.map(name => (
          <Words key={name} dim style={styles.weekday}>
            {name}
          </Words>
        ))}
        {monthDays(month).map((day, i) => {
          if (!day) return <View key={i} style={styles.day} />;
          const chosen = day === value;
          const off = Boolean((min && day < min) || (max && day > max));
          return (
            <Pressable
              key={day}
              style={[
                styles.day,
                {borderRadius: colors.radius, opacity: off ? 0.35 : 1},
                chosen && {backgroundColor: colors.accent},
              ]}
              disabled={off}
              onPress={() => onChange(day)}
              accessibilityLabel={dayLabel(day)}
              accessibilityState={{selected: chosen}}>
              <Words style={chosen ? {color: colors.accentFg} : day === today && {color: colors.accent, fontWeight: '700'}}>
                {Number(day.slice(-2))}
              </Words>
            </Pressable>
          );
        })}
      </View>
      <Pressable
        style={[styles.none, {borderTopColor: colors.line, opacity: value ? 1 : 0.35}]}
        disabled={!value}
        onPress={() => onChange('')}>
        <Words>No limit</Words>
      </Pressable>
    </View>
  );
}

const DAY = 38;

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 9,
    paddingVertical: 7,
  },
  text: {flexShrink: 1},
  place: {position: 'absolute'},
  box: {maxHeight: HIGHEST, flexShrink: 1, borderWidth: 1, overflow: 'hidden', elevation: 8},
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    minHeight: ROW,
    paddingLeft: 14,
    paddingRight: 12,
  },
  check: {width: 17},
  calendar: {width: DAY * 7 + 16, padding: 8, paddingBottom: 0},
  head: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  turn: {width: DAY, height: DAY, alignItems: 'center', justifyContent: 'center'},
  month: {fontWeight: '600'},
  days: {flexDirection: 'row', flexWrap: 'wrap'},
  weekday: {width: DAY, fontSize: 12, textAlign: 'center'},
  day: {width: DAY, height: DAY - 4, alignItems: 'center', justifyContent: 'center'},
  none: {borderTopWidth: 1, marginTop: 4, marginHorizontal: -8, paddingVertical: 10, alignItems: 'center'},
});
