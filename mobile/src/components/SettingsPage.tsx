// The settings: a page over the whole screen. First the list of its sections, then one of
// them at a time.

import {useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {
  ArrowLeft,
  ChevronRight,
  DatabaseBackup,
  Files,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react-native';
import {versionLine} from '@shared/console';
import {DEMO_NOTE} from '@shared/demo';
import type {Look, Message} from '@shared/types';

import {version} from '../../package.json';
import {inDemo} from '../lib/demo';
import {useBack} from '../lib/useBack';
import {useColors} from '../theme/theme';
import {Scroll} from './Scroll';
import {SettingsAppearance} from './SettingsAppearance';
import {SettingsBackup} from './SettingsBackup';
import {SettingsFiles} from './SettingsFiles';
import {SettingsGeneral} from './SettingsGeneral';
import {SettingsPrivacy} from './SettingsPrivacy';
import {Button, Note, Words} from './ui';

interface Props {
  userName: string;
  peerName: string;
  look: Look;
  onLookChange: (look: Look) => void;
  notificationsEnabled: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onStarred: () => void;
  onDeleted: () => void;
  onShowFile: (message: Message) => void;
  /** Close the settings and go to a message. */
  onJump: (id: string) => void;
  /** A backup was read; the list on screen is out of date. */
  onRestored: () => void;
  onClose: () => void;
}

type Section = 'general' | 'privacy' | 'appearance' | 'files' | 'backup';

const SECTIONS: ReadonlyArray<{id: Section; label: string; hint: string; icon: LucideIcon}> = [
  {id: 'general', label: 'General', hint: 'Notifications, receiving messages', icon: SlidersHorizontal},
  {id: 'privacy', label: 'Privacy', hint: 'Lock, PIN, fingerprint, password', icon: ShieldCheck},
  {id: 'appearance', label: 'Appearance', hint: 'View, colours, text size, clock', icon: Palette},
  {id: 'files', label: 'Files', hint: 'All files, used space, clean-up', icon: Files},
  {id: 'backup', label: 'Backup & export', hint: 'Save, restore, export', icon: DatabaseBackup},
];

export function SettingsPage(props: Props) {
  const colors = useColors();
  const [section, setSection] = useState<Section | null>(null);
  // Something that must not be interrupted is running.
  const [busy, setBusy] = useState(false);
  const back = () => {
    if (busy) return;
    if (section) setSection(null);
    else props.onClose();
  };
  useBack(true, back);

  return (
    <View style={[styles.page, {backgroundColor: colors.bg}]}>
      <View style={[styles.head, {backgroundColor: colors.bgPanel, borderBottomColor: colors.line}]}>
        {section && (
          <Pressable onPress={back} hitSlop={12} disabled={busy} accessibilityLabel="Back to the settings">
            <ArrowLeft size={22} color={colors.fg} />
          </Pressable>
        )}
        <Words style={styles.title}>{SECTIONS.find(({id}) => id === section)?.label ?? 'Settings'}</Words>
        <Button label="Back to chat" onPress={props.onClose} disabled={busy} />
      </View>
      {/* Each section begins at its top. */}
      <Scroll key={section} fill contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {inDemo() && <Note text={DEMO_NOTE} />}
        {!section && (
          <>
            <View style={[styles.list, {borderColor: colors.line, borderRadius: colors.radius, backgroundColor: colors.bgElevated}]}>
              {SECTIONS.map(({id, label, hint, icon: Icon}, i) => (
                <Pressable
                  key={id}
                  style={({pressed}) => [
                    styles.item,
                    i > 0 && {borderTopWidth: 1, borderTopColor: colors.line},
                    pressed && {backgroundColor: colors.border},
                  ]}
                  onPress={() => setSection(id)}
                  accessibilityRole="button">
                  <Icon size={21} color={colors.accent} />
                  <View style={styles.itemWords}>
                    <Words style={styles.itemLabel}>{label}</Words>
                    <Words dim style={styles.itemHint}>
                      {hint}
                    </Words>
                  </View>
                  <ChevronRight size={19} color={colors.fgDim} />
                </Pressable>
              ))}
            </View>
            <Words dim style={styles.version}>
              {versionLine(version)}
            </Words>
          </>
        )}
        {section === 'general' && (
          <SettingsGeneral
            notificationsEnabled={props.notificationsEnabled}
            onNotificationsChange={props.onNotificationsChange}
            onStarred={props.onStarred}
          />
        )}
        {section === 'privacy' && <SettingsPrivacy onDeleted={props.onDeleted} onBusy={setBusy} />}
        {section === 'appearance' && <SettingsAppearance look={props.look} onChange={props.onLookChange} />}
        {section === 'files' && (
          <SettingsFiles
            peerName={props.peerName}
            clock={props.look.clock}
            onShow={props.onShowFile}
            onJump={props.onJump}
          />
        )}
        {section === 'backup' && (
          <SettingsBackup
            userName={props.userName}
            peerName={props.peerName}
            clock={props.look.clock}
            onRestored={props.onRestored}
            onBusy={setBusy}
          />
        )}
      </Scroll>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {...StyleSheet.absoluteFill},
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 54,
    borderBottomWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  title: {flex: 1, fontSize: 17, lineHeight: 23, fontWeight: '700'},
  body: {padding: 14, paddingBottom: 40},
  list: {borderWidth: 1, overflow: 'hidden'},
  item: {flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, paddingVertical: 13},
  itemWords: {flex: 1},
  itemLabel: {fontWeight: '600', fontSize: 15},
  itemHint: {fontSize: 12.5},
  version: {marginTop: 16, fontSize: 12.5, textAlign: 'center'},
});
