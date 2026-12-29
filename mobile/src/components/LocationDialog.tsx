// Finds out where this phone is, and asks before that is sent. Or shares it live.

import {useEffect, useState} from 'react';
import {View} from 'react-native';
import {LIVE_MINUTES, locationText, parseLocation} from '@shared/files';
import type {Message} from '@shared/types';

import {errorText} from '../core/api';
import {startSharing} from '../lib/live';
import {findLocation} from '../lib/location';
import {useColors} from '../theme/theme';
import {Button, Choice, Dialog, Problem, Words} from './ui';

interface Props {
  peerName: string;
  onOpenLink: (url: string) => void;
  /** Sends the text; false when it failed. */
  onSend: (text: string) => Promise<boolean>;
  /** The message that says that it is shared live. */
  onShared: (message: Message) => void;
  onClose: () => void;
}

const distance = (metres: number) =>
  metres < 1000 ? `${Math.max(1, Math.round(metres))} m` : `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`;

const length = (minutes: number) =>
  minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`;

export function LocationDialog({peerName, onOpenLink, onSend, onShared, onClose}: Props) {
  const colors = useColors();
  const [found, setFound] = useState<{text: string; accuracy: number} | null>(null);
  const [minutes, setMinutes] = useState(LIVE_MINUTES[0]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    findLocation().then(
      ({latitude, longitude, accuracy}) =>
        alive && setFound({text: locationText(latitude, longitude), accuracy: accuracy ?? 0}),
      err => alive && setError(errorText(err)),
    );
    return () => {
      alive = false;
    };
  }, []);

  const send = async () => {
    setBusy(true);
    if (await onSend(found!.text)) onClose();
    else setBusy(false);
  };
  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      onShared(await startSharing(minutes));
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const part = {borderTopWidth: 1, borderTopColor: colors.line, marginTop: 14, paddingTop: 14, gap: 10} as const;
  return (
    <Dialog
      title={`Send ${peerName} where you are`}
      onClose={onClose}
      buttons={<Button label="Cancel" onPress={onClose} />}>
      <View style={{gap: 10}}>
        <Words style={{fontWeight: '700'}}>This place</Words>
        {found ? (
          <Words dim>
            Found, to within about {distance(found.accuracy)}.{' '}
            <Words style={{color: colors.tickRead}} onPress={() => onOpenLink(parseLocation(found.text)!.url)}>
              Look at the map
            </Words>
          </Words>
        ) : (
          !error && <Words dim>Finding your location…</Words>
        )}
        <Button label="Send this place" kind="primary" onPress={() => void send()} disabled={!found || busy} />
      </View>
      <View style={part}>
        <Words style={{fontWeight: '700'}}>Live location</Words>
        <Words dim>
          {peerName} sees you move on a map on their phone. It goes directly from phone to phone, so both of you have to be
          online. You can stop it at any time.
        </Words>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
          {LIVE_MINUTES.map(value => (
            <Choice key={value} label={length(value)} chosen={value === minutes} onPress={() => setMinutes(value)} />
          ))}
        </View>
        <Button label="Share live" kind="primary" onPress={() => void share()} disabled={busy} />
      </View>
      <Problem text={error} />
    </Dialog>
  );
}
