// Saving something where the person wants it. Android lets an app write only into
// folders that were chosen for it.

import {Directory, type File} from 'expo-file-system';

import {MessageError} from '../core/errors';
import {outside} from './outside';

/** Ask for a folder; null when the person changed their mind. */
export async function chooseFolder(): Promise<Directory | null> {
  try {
    return await outside(Directory.pickDirectoryAsync());
  } catch {
    return null;
  }
}

/** Android changes the ending of a name when it does not fit the type, except for this one. */
const ANY_TYPE = 'application/octet-stream';

export function newFile(folder: Directory, name: string): File {
  try {
    return folder.createFile(name, ANY_TYPE);
  } catch {
    throw new MessageError('The file could not be saved in this folder.');
  }
}

export async function writeText(folder: Directory, name: string, text: string): Promise<void> {
  const file = newFile(folder, name);
  try {
    await file.write(text);
  } catch {
    file.delete();
    throw new MessageError('The file could not be saved in this folder.');
  }
}

/** What a folder is called for the person: "Download/Chat". */
export function folderName(uri: string): string {
  const path = decodeURIComponent(uri.split('/').filter(Boolean).pop() ?? '');
  return path.replace(/^[^:]*:/, '') || 'the main folder';
}

