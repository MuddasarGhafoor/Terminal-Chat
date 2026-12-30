// Settings: notifications, starred messages, staying connected, and new versions.

import {useEffect, useState} from 'react';
import {AppState} from 'react-native';
import {DOWNLOAD_PAGE, lookForUpdate, UPDATES_HINT, type UpdateAnswer} from '@shared/updates';

import {version} from '../../package.json';
import {api} from '../core/api';
import {askUnlimited, hasBackground, isUnlimited} from '../core/background';
import {useOptions} from '../lib/useOptions';
import {Button, Group, Note, Row, SwitchRow} from './ui';

interface Props {
  notificationsEnabled: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onStarred: () => void;
}

export function SettingsGeneral({notificationsEnabled, onNotificationsChange, onStarred}: Props) {
  const {options, error, change, set} = useOptions();
  const [unlimited, setUnlimited] = useState(isUnlimited);

  const [update, setUpdate] = useState<UpdateAnswer | 'asking' | null>(null);
  const found = update === 'asking' ? null : update;
  const look = async () => {
    setUpdate('asking');
    setUpdate(await lookForUpdate(version));
  };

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
      <Group title="Updates">
        <Row label={`Version ${version}`} hint={found?.text ?? UPDATES_HINT}>
          {found?.newer ? (
            <Button label="Download" kind="primary" onPress={() => void change(api.openLink(DOWNLOAD_PAGE))} />
          ) : (
            <Button
              label={update === 'asking' ? 'Looking…' : 'Look'}
              onPress={() => void look()}
              disabled={update === 'asking'}
            />
          )}
        </Row>
      </Group>
    </>
  );
}
