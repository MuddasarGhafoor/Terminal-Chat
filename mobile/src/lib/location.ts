// Where this phone is.

import * as Location from 'expo-location';

import {MessageError} from '../core/errors';

/** Makes sure that the app may know it; throws words for the person. */
export async function allowLocation(): Promise<void> {
  const {granted, canAskAgain} = await Location.requestForegroundPermissionsAsync();
  if (!granted) {
    throw new MessageError(
      canAskAgain
        ? 'The app may not use your location.'
        : 'The app may not use your location. Allow it in the settings of your phone, under Apps, TerminalChat, Permissions.',
    );
  }
  if (!(await Location.hasServicesEnabledAsync())) throw new MessageError('Location is switched off on this phone.');
}

const FIND_MS = 20_000;
/** A place found this recently is good enough at once. */
const RECENT = {maxAge: 60_000, requiredAccuracy: 100};

export async function findLocation(): Promise<Location.LocationObjectCoords> {
  await allowLocation();
  const recent = await Location.getLastKnownPositionAsync(RECENT).catch(() => null);
  if (recent) return recent.coords;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('too late')), FIND_MS);
  });
  try {
    return (await Promise.race([Location.getCurrentPositionAsync({accuracy: Location.Accuracy.High}), late])).coords;
  } catch {
    throw new MessageError('Your location could not be found.');
  } finally {
    clearTimeout(timer);
  }
}
