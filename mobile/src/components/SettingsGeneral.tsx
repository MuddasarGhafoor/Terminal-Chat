// Settings: notifications, starred messages, and staying connected.

import {useEffect, useState} from 'react';
import {AppState} from 'react-native';

import {askUnlimited, hasBackground, isUnlimited} from '../core/background';
import {useOptions} from '../lib/useOptions';
import {Button, Group, Note, Row, SwitchRow} from './ui';

interface Props {
  notificationsEnabled: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onStarred: () => void;
}

export function SettingsGeneral({notificationsEnabled, onNotificationsChange, onStarred}: Props) {
  const {options, error, set} = useOptions();
  const [unlimited, setUnlimited] = useState(isUnlimited);

  // The question of Android is a window of its own.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => state === 'active' && setUnlimited(isUnlimited()));
    return () => subscription.remove();
  }, []);

  return (
    <>
      <Note text={error} bad />
      <Group title="Messages">
        <SwitchRow
          label="Notifications"
          hint="They never show what a message says."
          value={notificationsEnabled}
          onChange={onNotificationsChange}
        />
        <Row label="Starred messages" hint="Only you can see your stars.">
          <Button label="Show" onPress={onStarred} />
        </Row>
      </Group>
      <Group title="When the app is not open">
        <SwitchRow
          label="Receive messages all the time"
          hint={
            hasBackground
              ? 'Android shows a small, silent notification for as long as this is on.'
              : 'This works in the installed app, not in AppBeam.'
          }
          value={options.background && hasBackground}
          disabled={!hasBackground}
          onChange={value => set('background', value)}
        />
        {hasBackground && options.background && !unlimited && (
          <Row
            label="Battery"
            hint="Android stops the connection after a while to save battery. Allow the app to go on, so no message is late.">
            <Button label="Allow" onPress={askUnlimited} />
          </Row>
        )}
      </Group>
    </>
  );
}
