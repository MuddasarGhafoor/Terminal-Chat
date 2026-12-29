// What kind of file a name stands for, for other apps and for the player.

import {fileEnding, fileKind} from '@shared/files';

const SPECIAL: Record<string, string> = {
  jpg: 'image/jpeg',
  jfif: 'image/jpeg',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  oga: 'audio/ogg',
  pdf: 'application/pdf',
  zip: 'application/zip',
  json: 'application/json',
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/csv',
  html: 'text/html',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function mimeOf(name: string): string {
  const ending = fileEnding(name);
  if (SPECIAL[ending]) return SPECIAL[ending];
  const kind = fileKind(name);
  if (kind === 'file') return 'application/octet-stream';
  return `${kind === 'picture' ? 'image' : kind}/${ending}`;
}
