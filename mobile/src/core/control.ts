// Changes to a message, and what the apps tell each other about their keys and files.
//
// All of it travels as ordinary encrypted messages. The format is described in
// desktop/src-tauri/src/control.rs, and must stay identical to it.

import {encodeReply, isControl, parseChange, parseMessageContent, type MessageChange} from '@shared/messageText';

const START = String.fromCharCode(0x1d);
const SEP = String.fromCharCode(0x1f);
const FILE_START = String.fromCharCode(0x1c);

/** What a device tells the others about its key. */
export interface Announcement {
  id: string;
  /** The public half, in base64. */
  key: string;
  at: number;
  /** This device knows no other one yet and wants to hear from them. */
  ask?: boolean;
}

/** Only for the apps, about their keys. They are never shown. */
export type ServiceControl =
  | {kind: 'key'; targetId: string; key: Announcement}
  | {kind: 'askAgain'; targetId: string}
  | {kind: 'again'; targetId: string; createdAt: number; content: string};

export type Control = MessageChange | {kind: 'file'; targetId: string; arrived: boolean} | ServiceControl;

const encode = (...parts: Array<string | number>) => START + parts.join(SEP);

export const encodeFileState = (id: string, arrived: boolean) => encode('F', id, arrived ? 1 : 0);
export const encodeKey = (device: string, key: Announcement) => encode('K', device, JSON.stringify(key));
export const encodeAskAgain = (id: string) => encode('N', id);
export const encodeAgain = (id: string, createdAt: number, content: string) => encode('A', id, createdAt, content);

export const isService = (control: Control | null): control is ServiceControl =>
  control?.kind === 'key' || control?.kind === 'askAgain' || control?.kind === 'again';

function parseKey(text: string): Announcement | null {
  try {
    const {id, key, at, ask} = JSON.parse(text) as Announcement;
    const fits = typeof id === 'string' && typeof key === 'string' && Number.isSafeInteger(at);
    return fits ? {id, key, at, ...(ask === true && {ask})} : null;
  } catch {
    return null;
  }
}

export function parseControl(content: string): Control | null {
  if (!isControl(content)) return null;
  const change = parseChange(content);
  if (change) {
    // An edit cannot turn a text into a file.
    const isFile = change.kind === 'edit' && isFileContent(change.content);
    return isFile || change.targetId.length > 64 ? null : change;
  }
  const [kind, targetId, ...rest] = content.slice(1).split(SEP);
  if (!targetId || targetId.length > 64) return null;
  const value = rest.length ? rest.join(SEP) : null;
  if (kind === 'N' && value === null) return {kind: 'askAgain', targetId};
  if (value === null) return null;
  if (kind === 'F' && (value === '1' || value === '0')) return {kind: 'file', targetId, arrived: value === '1'};
  if (kind === 'K') {
    const key = parseKey(value);
    return key && {kind: 'key', targetId, key};
  }
  if (kind === 'A') {
    const at = value.indexOf(SEP);
    const inner = value.slice(at + 1);
    const createdAt = Number(value.slice(0, at));
    // Only messages are sent again, never what the apps say to each other.
    if (at < 1 || !Number.isSafeInteger(createdAt) || isService(parseControl(inner))) return null;
    return {kind: 'again', targetId, createdAt, content: inner};
  }
  return null;
}

/** What a message says about the file it announces. */
export interface FileHeader {
  /** Base64 of the key the file is sealed with. */
  key: string;
  size: number;
  width?: number;
  height?: number;
  voice?: number;
}

export function encodeFile(replyTo: string | null, header: FileHeader, name: string): string {
  const body = `${FILE_START}${JSON.stringify(header)}${SEP}${name}`;
  return replyTo ? encodeReply(replyTo, body) : body;
}

/** The part after a reply header. */
function withoutReply(content: string): string {
  const {replyToId} = parseMessageContent(content);
  return replyToId ? content.slice(replyToId.length + 2) : content;
}

const isFileContent = (content: string) => withoutReply(content).startsWith(FILE_START);

/** The file a message announces, and its name. */
export function parseFileHeader(content: string): {header: FileHeader; name: string} | null {
  const text = withoutReply(content);
  const sep = text.indexOf(SEP);
  if (!text.startsWith(FILE_START) || sep < 0) return null;
  try {
    const header = JSON.parse(text.slice(1, sep)) as FileHeader;
    const fits = typeof header.key === 'string' && Number.isSafeInteger(header.size) && header.size >= 0;
    return fits ? {header, name: text.slice(sep + 1)} : null;
  } catch {
    return null;
  }
}
