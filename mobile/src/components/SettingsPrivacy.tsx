// Settings: locking and hiding the chat, PIN, fingerprint and password, and deleting
// everything.

import {useCallback, useEffect, useState} from 'react';
import {isPin} from '@shared/console';

import {api} from '../core/api';
import {useOptions} from '../lib/useOptions';
import {SecretForm} from './SecretForm';
import {Select} from './Select';
import {Button, Group, Note, Row, SwitchRow} from './ui';

interface Props {
  /** The chat is empty now. */
  onDeleted: () => void;
  onBusy: (busy: boolean) => void;
}

const AWAY: ReadonlyArray<readonly [number, string]> = [
  [1, 'After 1 minute'],
  ...[2, 5, 10, 15, 30, 60].map(minutes => [minutes, `After ${minutes} minutes`] as const),
  [0, 'Never'],
];

type Form = 'password' | 'pin' | 'noPin' | 'fingerprint' | 'noFingerprint' | 'delete';

export function SettingsPrivacy({onDeleted, onBusy}: Props) {
  const {options, error, set} = useOptions();
  const [unlock, setUnlock] = useState({pin: false, fingerprint: false, canUseFingerprint: false});
  const [form, setForm] = useState<Form | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(() => void api.unlockOptions().then(setUnlock, () => undefined), []);
  useEffect(load, [load]);

  const start = (what: Form) => {
    setResult(null);
    setForm(what);
  };
  /** The form ended; read the settings again and say what happened. */
  const ends = (said: string, then?: () => void) => ({
    onBusy,
    onDone: (done: boolean) => {
      setForm(null);
      setResult(done ? said : null);
      if (done) then?.();
      load();
    },
  });

  switch (form) {
    case 'password':
      return (
        <SecretForm
          title="Change password"
          text="The new password counts on this phone only. Your computer and the backups you saved so far keep the old one. A forgotten password cannot be recovered."
          fields={['Current password', 'New password (at least 10 characters)', 'New password again']}
          action="Change password"
          check={([, next, repeat]) => (next === repeat ? null : 'The new passwords are not the same.')}
          run={([current, next]) => api.changePassword(current, next)}
          {...ends('The password was changed.')}
        />
      );
    case 'pin':
      return (
        <SecretForm
          title={unlock.pin ? 'Change PIN' : 'Set a PIN'}
          text="The PIN opens the chat in place of the password. After 5 wrong PINs the password is needed."
          fields={['Password', {label: 'New PIN (4 to 8 digits)', digits: true}, {label: 'New PIN again', digits: true}]}
          action="Save PIN"
          check={([, pin, repeat]) =>
            !isPin(pin) ? 'A PIN has 4 to 8 digits.' : pin === repeat ? null : 'The two PINs are not the same.'
          }
          run={([password, pin]) => api.setPin(password, pin)}
          {...ends('The PIN is set. Lock the chat to try it.')}
        />
      );
    case 'noPin':
      return (
        <SecretForm
          title="Remove PIN"
          text="From then on the chat opens with the password."
          fields={['Password']}
          action="Remove PIN"
          run={([password]) => api.setPin(password, null)}
          {...ends('The PIN was removed.')}
        />
      );
    case 'fingerprint':
    case 'noFingerprint': {
      const on = form === 'fingerprint';
      return (
        <SecretForm
          title={on ? 'Use the fingerprint' : 'Switch the fingerprint off'}
          text={
            on
              ? 'Every fingerprint saved on this phone will open the chat. When a new one is added to the phone, it stops working until you switch it on again.'
              : 'From then on the chat opens with the PIN or the password.'
          }
          fields={['Password']}
          action={on ? 'Switch on' : 'Switch off'}
          run={([password]) => api.setFingerprint(password, on)}
          {...ends(on ? 'Your fingerprint opens the chat now.' : 'The fingerprint is switched off.')}
        />
      );
    }
    case 'delete':
      return (
        <SecretForm
          title="Delete the chat on this phone"
          text="This permanently deletes your copy of every message and file on this phone, and the automatic backups. It cannot be undone, and does not affect the other person's history or backups you saved yourself."
          fields={['Password']}
          action="Delete"
          danger
          run={([password]) => api.deleteChat(password)}
          {...ends('The chat was deleted.', onDeleted)}
        />
      );
  }

  return (
    <>
      <Note text={result} />
      <Note text={error} bad />
      <Group title="Locking">
        <Row label="Lock the chat when you leave the app" stacked>
          <Select
            label="Lock the chat"
            value={options.lockAfterMinutes}
            options={AWAY}
            onChange={minutes => set('lockAfterMinutes', minutes)}
          />
        </Row>
      </Group>
      <Group title="Hiding">
        <SwitchRow
          label="Hide the chat from screenshots"
          hint="Also from recordings, and from the list of recent apps."
          value={options.hideScreen}
          onChange={value => set('hideScreen', value)}
        />
        <SwitchRow
          label="Hide behind a busy terminal"
          hint="Made-up system messages instead of the start screen. Hold the screen for a moment to end them."
          value={options.decoyTerminal}
          onChange={value => set('decoyTerminal', value)}
        />
      </Group>
      <Group title="PIN">
        <Row label="PIN in place of the password" hint="4 to 8 digits. It is protected by the security chip of the phone.">
          {unlock.pin && <Button label="Remove" onPress={() => start('noPin')} />}
          <Button label={unlock.pin ? 'Change PIN' : 'Set a PIN'} onPress={() => start('pin')} />
        </Row>
      </Group>
      <Group title="Fingerprint">
        <SwitchRow
          label="Open the chat with your fingerprint"
          hint={
            unlock.canUseFingerprint
              ? 'The PIN and the password still work.'
              : 'There is no fingerprint on this phone yet. You can add one in the settings of the phone.'
          }
          value={unlock.fingerprint}
          disabled={!unlock.canUseFingerprint && !unlock.fingerprint}
          onChange={on => start(on ? 'fingerprint' : 'noFingerprint')}
        />
      </Group>
      <Group title="Password">
        <Row label="Password of this phone" hint="Your computer keeps its own.">
          <Button label="Change" onPress={() => start('password')} />
        </Row>
      </Group>
      <Group title="Delete">
        <Row label="Chat on this phone" hint="The other person keeps their copy.">
          <Button label="Delete chat" kind="dangerOutline" onPress={() => start('delete')} />
        </Row>
      </Group>
    </>
  );
}
