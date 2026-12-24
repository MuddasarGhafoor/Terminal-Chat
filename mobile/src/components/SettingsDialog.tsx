// Settings, in sections.

import React, {useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {linePrefix} from '@shared/console';
import {ACCENTS, LINE_STYLES, TEXT_SIZES, THEMES, type Look, type TextSize, type Theme} from '@shared/types';
import {core, errorText} from '../core/session';
import {colorsFor, type ThemeColors} from '../theme/theme';
import {Dialog} from './Dialog';

interface Props {
  colors: ThemeColors;
  look: Look;
  userName: string;
  onLookChange: (look: Look) => void;
  onDeleteChat: () => void;
  onClose: () => void;
}

const SECTIONS = ['Privacy', 'Appearance'] as const;
const THEME_NAMES: Record<Theme, string> = {
  terminal: 'Terminal',
  dark: 'Bubbles, dark',
  light: 'Bubbles, light',
};
const EXAMPLE_TIME = Date.now();
const SIZE_NAMES: Record<TextSize, string> = {
  small: 'Small',
  normal: 'Normal',
  large: 'Large',
  huge: 'Very large',
};

export function SettingsDialog({colors, look, userName, onLookChange, onDeleteChat, onClose}: Props) {
  const [section, setSection] = useState<(typeof SECTIONS)[number]>('Privacy');
  const [busy, setBusy] = useState(false);

  return (
    <Dialog colors={colors} title="Settings" busy={busy} onClose={onClose}>
      <View style={[styles.tabs, {borderBottomColor: colors.border}]}>
        {SECTIONS.map(name => (
          <Pressable
            key={name}
            disabled={busy}
            onPress={() => setSection(name)}
            accessibilityRole="tab"
            accessibilityState={{selected: name === section}}
            style={[styles.tab, name === section && {borderBottomColor: colors.accent}]}>
            <Text style={[styles.tabText, {color: name === section ? colors.fg : colors.fgDim}]}>{name}</Text>
          </Pressable>
        ))}
      </View>
      {section === 'Privacy' ? (
        <Privacy colors={colors} onDeleteChat={onDeleteChat} busy={busy} onBusy={setBusy} />
      ) : (
        <Appearance colors={colors} look={look} userName={userName} onChange={onLookChange} />
      )}
    </Dialog>
  );
}

interface PrivacyProps {
  colors: ThemeColors;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onDeleteChat: () => void;
}

function Privacy({colors, busy, onBusy, onDeleteChat}: PrivacyProps) {
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = (open: boolean) => {
    setChanging(open);
    setCurrent('');
    setNext('');
    setRepeat('');
    setError(null);
    setResult(null);
  };

  const submit = async () => {
    if (busy) return;
    if (next !== repeat) {
      setError('The new passwords are not the same.');
      return;
    }
    onBusy(true);
    setError(null);
    try {
      await core.changePassword(current, next);
      start(false);
      setResult('The password was changed.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      onBusy(false);
    }
  };

  const field = (label: string, value: string, onChangeText: (value: string) => void) => (
    <TextInput
      style={[styles.input, {backgroundColor: colors.bgPanel, color: colors.fg, borderColor: colors.border}]}
      placeholder={label}
      placeholderTextColor={colors.fgFaint}
      secureTextEntry
      autoCapitalize="none"
      editable={!busy}
      value={value}
      onChangeText={onChangeText}
    />
  );
  const button = (label: string, onPress: () => void, color = colors.fgDim, disabled = busy) => (
    <Pressable
      style={[styles.button, {borderColor: color, opacity: disabled ? 0.5 : 1}]}
      onPress={onPress}
      disabled={disabled}>
      <Text style={[styles.buttonText, {color}]}>{label}</Text>
    </Pressable>
  );
  const message = (text: string | null, color: string) =>
    text && <Text style={[styles.hint, {color}]}>{text}</Text>;

  if (changing) {
    return (
      <View style={styles.form}>
        {message(
          'The new password counts on this phone only. Your computer keeps the old one. A forgotten password cannot be recovered.',
          colors.fgDim,
        )}
        {field('Current password', current, setCurrent)}
        {field('New password (at least 10 characters)', next, setNext)}
        {field('New password again', repeat, setRepeat)}
        {message(error, colors.danger)}
        <View style={styles.row}>
          {button('Cancel', () => start(false))}
          {busy ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            button('Change password', () => void submit(), colors.accent, !current || !next || !repeat)
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.form}>
      <View style={styles.setting}>
        <Text style={[styles.label, {color: colors.fg}]}>Password</Text>
        {button('Change password', () => start(true))}
      </View>
      <View style={styles.setting}>
        <View style={styles.grow}>
          <Text style={[styles.label, {color: colors.fg}]}>Chat on this phone</Text>
          {message('The other person keeps their copy.', colors.fgDim)}
        </View>
        {button('Delete chat', onDeleteChat, colors.danger)}
      </View>
      {message(result, colors.accent)}
    </View>
  );
}

interface AppearanceProps {
  colors: ThemeColors;
  look: Look;
  userName: string;
  onChange: (look: Look) => void;
}

function Appearance({colors, look, userName, onChange}: AppearanceProps) {
  const choice = (label: string, selected: boolean, onPress: () => void, fontSize = 14) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{checked: selected}}
      style={[styles.choice, {borderColor: selected ? colors.accent : colors.border}]}>
      <Text style={{color: selected ? colors.fg : colors.fgDim, fontSize}}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.form}>
      <Text style={[styles.label, {color: colors.fg}]}>View</Text>
      <View style={styles.choices}>
        {THEMES.map(theme => choice(THEME_NAMES[theme], theme === look.theme, () => onChange({...look, theme})))}
      </View>
      {colors.terminal && (
        <>
          <Text style={[styles.label, {color: colors.fg}]}>Start of a line</Text>
          <View style={styles.choices}>
            {LINE_STYLES.map(lineStyle =>
              choice(
                `${linePrefix(lineStyle, userName, EXAMPLE_TIME)}message`,
                lineStyle === look.lineStyle,
                () => onChange({...look, lineStyle}),
                12,
              ),
            )}
          </View>
        </>
      )}
      <Text style={[styles.label, {color: colors.fg}]}>Accent colour</Text>
      <View style={styles.choices}>
        {ACCENTS.map(accent => (
          <Pressable
            key={accent}
            onPress={() => onChange({...look, accent})}
            accessibilityRole="radio"
            accessibilityLabel={accent}
            accessibilityState={{checked: accent === look.accent}}
            style={[styles.accent, {borderColor: accent === look.accent ? colors.fg : 'transparent'}]}>
            <View style={[styles.dot, {backgroundColor: colorsFor({...look, accent}).accent}]} />
          </Pressable>
        ))}
      </View>
      <Text style={[styles.label, {color: colors.fg}]}>Text size</Text>
      <View style={styles.choices}>
        {(Object.keys(TEXT_SIZES) as TextSize[]).map(textSize =>
          choice(
            SIZE_NAMES[textSize],
            textSize === look.textSize,
            () => onChange({...look, textSize}),
            14 * TEXT_SIZES[textSize],
          ),
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    marginBottom: 14,
  },
  tab: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  form: {
    gap: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
  },
  setting: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  grow: {
    flex: 1,
  },
  label: {
    fontSize: 14.5,
  },
  hint: {
    fontSize: 13,
    lineHeight: 19,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 15,
  },
  button: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  buttonText: {
    fontSize: 14,
    fontWeight: '600',
  },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 9,
    marginBottom: 6,
  },
  choice: {
    borderWidth: 1.5,
    borderRadius: 9,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  accent: {
    padding: 3,
    borderWidth: 2,
    borderRadius: 20,
  },
  dot: {
    width: 27,
    height: 27,
    borderRadius: 14,
  },
});
