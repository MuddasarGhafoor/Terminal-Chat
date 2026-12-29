// Settings: save the chat to an encrypted file, by itself or by hand, and read one back.
// Or export it for anyone to read.

import {useState} from 'react';
import {clockTime} from '@shared/console';
import {formatDateSeparator} from '@shared/format';
import type {Clock} from '@shared/types';

import {api} from '../core/api';
import {pickText} from '../lib/pick';
import {folderName} from '../lib/save';
import {useOptions} from '../lib/useOptions';
import {ExportChat} from './ExportChat';
import {SecretForm} from './SecretForm';
import {Button, Group, Note, Row, SwitchRow} from './ui';

interface Props {
  userName: string;
  peerName: string;
  clock: Clock;
  onRestored: () => void;
  onBusy: (busy: boolean) => void;
}

type Page = {kind: 'save' | 'export'} | {kind: 'restore'; content: string; name: string};

export function SettingsBackup({userName, peerName, clock, onRestored, onBusy}: Props) {
  const {options, error, change} = useOptions();
  const [page, setPage] = useState<Page | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const start = (next: Page) => {
    setResult(null);
    setPage(next);
  };
  const end = (said: string | null) => {
    setPage(null);
    setResult(said);
  };

  const pickFile = async () => {
    const file = await pickText();
    if (file) start({kind: 'restore', content: file.text, name: file.name});
  };

  if (page?.kind === 'export') {
    return (
      <ExportChat
        userName={userName}
        peerName={peerName}
        onBusy={onBusy}
        onDone={folder => end(folder && `Saved: ${folder}`)}
      />
    );
  }
  if (page?.kind === 'save') {
    return (
      <SecretForm
        title="Save a backup"
        text="Enter your password. The same password opens the backup. Then choose a folder."
        fields={['Password']}
        action="Save"
        run={([password]) => api.exportBackup(password)}
        onBusy={onBusy}
        onDone={(_, saved) => end(saved ? `Saved: ${saved}` : null)}
      />
    );
  }
  if (page?.kind === 'restore') {
    return (
      <SecretForm
        title="Restore a backup"
        text={`Enter the password that was used to save ${page.name}. Messages you already have stay as they are.`}
        fields={['Password']}
        action="Restore"
        run={([password]) => api.importBackup(page.content, password)}
        onBusy={onBusy}
        onDone={(done, added) => {
          end(done ? (added === 1 ? '1 message was added.' : `${added} messages were added.`) : null);
          if (done) onRestored();
        }}
      />
    );
  }

  const {backupFolder, backupAt} = options;
  return (
    <>
      <Note text={result} />
      <Note text={error} bad />
      <Group title="By itself">
        <SwitchRow
          label="Back up every night at 12"
          hint={`You choose a folder, and the last 7 days are kept there. If the app is not running then, it is done when you open it. ${
            backupAt
              ? `Newest: ${formatDateSeparator(backupAt)}, ${clockTime(backupAt, clock)}.`
              : 'There is none yet.'
          }`}
          value={backupFolder !== null}
          disabled={working}
          onChange={on => {
            setWorking(true);
            void change(api.setAutoBackup(on)).finally(() => setWorking(false));
          }}
        />
        {backupFolder && <Row label="Folder" hint={folderName(backupFolder)} />}
      </Group>
      <Group title="By hand">
        <Row
          stacked
          label="Save the whole chat to one encrypted file"
          hint="Without the files you sent or received. It opens only with the password you have when you save it.">
          <Button label="Save a backup" onPress={() => start({kind: 'save'})} />
        </Row>
        <Row stacked label="Read a saved file back" hint="Also one from your computer. Messages you already have stay as they are.">
          <Button label="Restore a backup" onPress={() => void change(pickFile())} />
        </Row>
      </Group>
      <Group title="Export">
        <Row
          stacked
          label="Save the chat for anyone to read"
          hint="A text, with the pictures, videos and files you choose. It is not encrypted.">
          <Button label="Export chat" onPress={() => start({kind: 'export'})} />
        </Row>
      </Group>
    </>
  );
}
