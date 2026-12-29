// The parts that dialogs and settings are made of.

import React, {useState} from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
} from 'react-native';
import {Check, ChevronDown, Eye, EyeOff} from 'lucide-react-native';
import {KeyboardAvoidingView} from 'react-native-keyboard-controller';

import {useColors} from '../theme/theme';

/** Text in the font and colour of the view. */
export function Words({style, dim, ...rest}: TextProps & {dim?: boolean}) {
  const colors = useColors();
  return <Text {...rest} style={[styles.words, {color: dim ? colors.fgDim : colors.fg, fontFamily: colors.font}, style]} />;
}

interface ButtonProps {
  label: string;
  onPress: () => void;
  kind?: 'plain' | 'primary' | 'danger' | 'dangerOutline';
  disabled?: boolean;
}

export function Button({label, onPress, kind = 'plain', disabled = false}: ButtonProps) {
  const colors = useColors();
  const look = {
    plain: {box: {borderColor: colors.line}, text: colors.fg},
    primary: {box: {backgroundColor: colors.accent, borderColor: colors.accent}, text: colors.accentFg},
    danger: {box: {backgroundColor: colors.danger, borderColor: colors.danger}, text: '#ffffff'},
    dangerOutline: {box: {borderColor: colors.danger}, text: colors.danger},
  }[kind];
  return (
    <Pressable
      style={({pressed}) => [
        styles.button,
        look.box,
        {borderRadius: colors.radius, opacity: disabled ? 0.45 : pressed ? 0.7 : 1},
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button">
      <Text style={[styles.buttonText, {color: look.text, fontFamily: colors.font}]}>{label}</Text>
    </Pressable>
  );
}

/** A box in the middle of the screen. */
export function Dialog({
  title,
  busy = false,
  scrolls = true,
  onClose,
  buttons,
  children,
}: {
  title: string;
  /** Something that must not be interrupted is running. */
  busy?: boolean;
  /** Something inside scrolls by itself otherwise. */
  scrolls?: boolean;
  onClose: () => void;
  buttons?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const colors = useColors();
  return (
    <Modal transparent animationType="fade" onRequestClose={() => void (busy || onClose())} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={[styles.overlay, {backgroundColor: colors.overlay}]}>
        <View
          style={[
            styles.dialog,
            {backgroundColor: colors.bgElevated, borderColor: colors.line, borderRadius: colors.radius * 1.5},
          ]}>
          <Words style={styles.title}>{title}</Words>
          {scrolls ? (
            <ScrollView style={styles.dialogPage} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
          ) : (
            children
          )}
          {buttons && <View style={styles.buttons}>{buttons}</View>}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Problem({text}: {text: string | null}) {
  const colors = useColors();
  return text ? <Words style={[styles.problem, {color: colors.danger}]}>{text}</Words> : null;
}

/** One line to type on; a secret one shows dots until the eye is tapped. */
export function Field({secret = false, style, ...rest}: TextInputProps & {secret?: boolean}) {
  const colors = useColors();
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <View style={[styles.field, {backgroundColor: colors.bg, borderColor: colors.line, borderRadius: colors.radius}]}>
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.fgFaint}
        accessibilityLabel={rest.placeholder}
        {...rest}
        secureTextEntry={secret && !shown}
        style={[styles.fieldText, {color: colors.fg, fontFamily: colors.font}, style]}
      />
      {secret && Boolean(rest.value) && (
        <Pressable
          onPress={() => setShown(!shown)}
          hitSlop={10}
          accessibilityLabel={shown ? 'Hide the password' : 'Show the password'}>
          <Icon size={18} color={colors.fgDim} />
        </Pressable>
      )}
    </View>
  );
}

// --- Settings ---------------------------------------------------------------------

/** A section with a title and a frame of its own. */
export function Group({title, children}: {title: string; children: React.ReactNode}) {
  const colors = useColors();
  return (
    <View style={[styles.group, {borderColor: colors.line, backgroundColor: colors.bgElevated, borderRadius: colors.radius}]}>
      <View style={[styles.groupTitle, {borderBottomColor: colors.line, backgroundColor: colors.bgPanel}]}>
        <Words style={styles.groupTitleText}>{title}</Words>
      </View>
      {React.Children.toArray(children).map((child, i) => (
        <View key={i} style={i > 0 && {borderTopWidth: 1, borderTopColor: colors.border}}>
          {child}
        </View>
      ))}
    </View>
  );
}

interface RowProps {
  label: string;
  hint?: string | false | null;
  /** The controls are below the words. */
  stacked?: boolean;
  children?: React.ReactNode;
}

export function Row({label, hint, stacked = false, children}: RowProps) {
  return (
    <View style={stacked ? styles.stacked : styles.row}>
      <View style={stacked ? undefined : styles.rowWords}>
        <Words>{label}</Words>
        {hint ? (
          <Words dim style={styles.hint}>
            {hint}
          </Words>
        ) : null}
      </View>
      {children && <View style={styles.rowControls}>{children}</View>}
    </View>
  );
}

export function SwitchRow({
  value,
  onChange,
  disabled,
  ...rest
}: RowProps & {value: boolean; onChange: (value: boolean) => void; disabled?: boolean}) {
  const colors = useColors();
  return (
    <Row {...rest}>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        accessibilityLabel={rest.label}
        trackColor={{true: colors.accent, false: colors.line}}
        thumbColor={value ? '#ffffff' : colors.fgDim}
      />
    </Row>
  );
}

export function CheckBox({label, checked, onChange}: {label: string; checked: boolean; onChange: (value: boolean) => void}) {
  const colors = useColors();
  return (
    <Pressable
      style={styles.check}
      onPress={() => onChange(!checked)}
      accessibilityRole="checkbox"
      accessibilityState={{checked}}
      accessibilityLabel={label}>
      <View
        style={[
          styles.checkBox,
          {borderColor: checked ? colors.accent : colors.fgDim, borderRadius: colors.radius / 2},
          checked && {backgroundColor: colors.accent},
        ]}>
        {checked && <Check size={14} color={colors.accentFg} strokeWidth={3} />}
      </View>
      <Words>{label}</Words>
    </Pressable>
  );
}

/** One of a few choices, each a box. */
export function Choice({
  chosen,
  onPress,
  label,
  style,
  children,
}: {
  chosen: boolean;
  onPress: () => void;
  label: string;
  style?: StyleProp<TextStyle>;
  children?: React.ReactNode;
}) {
  const colors = useColors();
  return (
    <Pressable
      style={[
        styles.choice,
        {borderColor: chosen ? colors.accent : colors.line, borderRadius: colors.radius},
        chosen && {backgroundColor: colors.bg},
      ]}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{checked: chosen}}
      accessibilityLabel={label}>
      {children}
      <Words style={style}>{label}</Words>
    </Pressable>
  );
}

/** One of several choices: a button that opens the list of them. */
export function Select<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        style={[styles.select, {borderColor: colors.line, borderRadius: colors.radius, opacity: disabled ? 0.45 : 1}]}
        onPress={() => setOpen(true)}
        disabled={disabled}
        accessibilityLabel={label}>
        <Words style={styles.selectText}>{options.find(([option]) => option === value)?.[1] ?? '…'}</Words>
        <ChevronDown size={16} color={colors.fgDim} />
      </Pressable>
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)} buttons={<Button label="Cancel" onPress={() => setOpen(false)} />}>
          {options.map(([option, name]) => (
            <Pressable
              key={option}
              style={[styles.option, {borderTopColor: colors.border}]}
              onPress={() => {
                setOpen(false);
                onChange(option);
              }}
              accessibilityRole="radio"
              accessibilityState={{checked: option === value}}>
              <Words style={option === value && {color: colors.accent}}>{name}</Words>
              {option === value && <Check size={17} color={colors.accent} />}
            </Pressable>
          ))}
        </Dialog>
      )}
    </>
  );
}

/** What was done, or what went wrong, above a page of the settings. */
export function Note({text, bad = false}: {text: string | null; bad?: boolean}) {
  const colors = useColors();
  if (!text) return null;
  return (
    <View style={[styles.note, {borderColor: bad ? colors.danger : colors.accent, borderRadius: colors.radius}]}>
      <Words style={bad && {color: colors.danger}}>{text}</Words>
    </View>
  );
}

const styles = StyleSheet.create({
  words: {fontSize: 14, lineHeight: 20},
  button: {
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
    alignItems: 'center',
  },
  buttonText: {fontSize: 13.5, fontWeight: '600'},
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 9,
    marginTop: 16,
  },
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  dialog: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '88%',
    borderWidth: 1,
    padding: 18,
  },
  dialogPage: {flexGrow: 0},
  title: {fontSize: 17, lineHeight: 23, fontWeight: '700', marginBottom: 10},
  problem: {marginTop: 10},
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 12,
    marginTop: 10,
    minHeight: 44,
  },
  fieldText: {flex: 1, fontSize: 15, paddingVertical: 9},
  group: {borderWidth: 1, marginBottom: 20, overflow: 'hidden'},
  groupTitle: {borderBottomWidth: 1, paddingHorizontal: 14, paddingVertical: 9},
  groupTitleText: {fontWeight: '700'},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  stacked: {gap: 10, paddingHorizontal: 14, paddingVertical: 12},
  rowWords: {flex: 1},
  rowControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    flexShrink: 1,
    gap: 9,
  },
  hint: {fontSize: 12.5, lineHeight: 18, marginTop: 2},
  check: {flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 5, paddingRight: 10},
  checkBox: {width: 20, height: 20, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  choice: {
    borderWidth: 1,
    minWidth: 74,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  select: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 9,
    paddingVertical: 7,
  },
  selectText: {flexShrink: 1},
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    paddingVertical: 13,
  },
  note: {borderWidth: 1, padding: 12, marginBottom: 16},
});
