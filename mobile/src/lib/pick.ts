// Lets the person choose files, pictures and videos of this phone, or make new ones.

import {Image} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import {File, Paths} from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import {fileKind} from '@shared/files';

import type {NewFile} from '../core/api';
import {MessageError} from '../core/errors';
import {outside} from './outside';
import {nameStamp} from './time';

export interface PickedFile extends NewFile {
  size: number;
}

/** How big a picture is, so the chat of the other person can leave the right room. */
const pixels = (uri: string) =>
  new Promise<{width?: number; height?: number}>(resolve =>
    Image.getSize(
      uri,
      (width, height) => resolve({width, height}),
      () => resolve({}),
    ),
  );

export async function pickFiles(): Promise<PickedFile[]> {
  // The files stay where they are. A copy would be readable for as long as it is there.
  const {assets} = await outside(
    DocumentPicker.getDocumentAsync({multiple: true, copyToCacheDirectory: false, type: '*/*'}),
  );
  return Promise.all(
    (assets ?? []).map(async ({uri, name, size}) => ({
      uri,
      name,
      size: size ?? new File(uri).size ?? 0,
      ...(fileKind(name) === 'picture' && (await pixels(uri))),
    })),
  );
}

/** Take a photo or a video with the camera of the phone. It is only sent, and does not get
 *  into the gallery. */
export async function takeWithCamera(film: boolean): Promise<PickedFile[]> {
  const {granted, canAskAgain} = await outside(ImagePicker.requestCameraPermissionsAsync());
  if (!granted) {
    throw new MessageError(
      canAskAgain
        ? 'The app may not use the camera.'
        : 'The app may not use the camera. Allow it in the settings of your phone, under Apps, TerminalChat, Permissions.',
    );
  }
  let assets;
  try {
    ({assets} = await outside(
      ImagePicker.launchCameraAsync({mediaTypes: film ? 'videos' : 'images', quality: 1, exif: false}),
    ));
  } catch {
    throw new MessageError('The camera could not be opened.');
  }
  return (assets ?? []).map(({uri, fileSize, width, height}) => ({
    uri,
    name: `${film ? 'Video' : 'Photo'} ${nameStamp()}${uri.slice(uri.lastIndexOf('.'))}`,
    size: fileSize ?? new File(uri).size ?? 0,
    width,
    height,
  }));
}

export async function pickPictures(): Promise<PickedFile[]> {
  const {assets} = await outside(
    ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      orderedSelection: true,
      quality: 1,
      exif: false,
    }),
  );
  return (assets ?? []).map(({uri, fileName, fileSize, width, height}) => ({
    uri,
    name: fileName ?? uri.slice(uri.lastIndexOf('/') + 1),
    size: fileSize ?? new File(uri).size ?? 0,
    width,
    height,
  }));
}

/** One file that this app made, as text; null when nothing was picked. */
export async function pickText(): Promise<{name: string; text: string} | null> {
  const {assets} = await outside(DocumentPicker.getDocumentAsync({copyToCacheDirectory: false, type: '*/*'}));
  return assets?.[0] ? {name: assets[0].name, text: await new File(assets[0].uri).text()} : null;
}

/** The picker for pictures makes copies, which are no longer needed once they are sent. */
export function forgetPicked(files: readonly PickedFile[]): void {
  for (const {uri} of files) {
    if (!uri.startsWith(Paths.cache.uri)) continue;
    try {
      new File(uri).delete();
    } catch {
      // Android empties the cache by itself.
    }
  }
}
