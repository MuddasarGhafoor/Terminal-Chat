// Files, pictures and videos that belong to messages.
//
// A port of desktop/src-tauri/src/files.rs. A file is kept as it travels: numbered
// blocks of 64 KB, which open only with the key inside the message. Deleting the
// message therefore makes the file unreadable, and a new password does not have to
// touch it.
//
// In the private folder of the app, named after the message:
//   * `<id>`       the complete file
//   * `<id>.part`  what has arrived so far
//   * `<id>.new`   being added right now
//
// Android shows pictures and plays sound only from files, so a readable copy is made
// for that. The copies are in the private cache of the app, and disappear when the
// chat is locked and when the app starts.

import {Directory, File, FileMode, Paths} from 'expo-file-system';
import {MAX_FILE_BYTES} from '@shared/files';

import {blockNonce, gcmOpen, gcmSeal} from './crypto';
import type {FileRow} from './db';
import {MessageError} from './errors';
import {base64ToBytes, concatBytes} from '../lib/encoding';
import {randomBytes, uuidv4} from '../lib/rand';

/** A block of a file, and the same one sealed. */
const SEALED = 64 * 1024;
const TAG = 16;
const PLAIN = SEALED - TAG;
/** So many blocks are read, sealed and written at once. */
const BLOCKS = 16;

const MAX_NAME_CHARS = 150;

/** Programs and scripts. They can be saved, but not opened from the chat. */
const RISKY = new Set(
  `apk apkm apks appinstaller application appref-ms appx appxbundle bat chm cmd com cpl dex diagcab dll exe gadget
   hta inf iso img jar js jse library-ms lnk mht mhtml msc msi msix msixbundle msp mst pif ps1 psm1 py pyw reg scf
   scr search-ms sh settingcontent-ms url vb vbe vbs vhd vhdx website ws wsf wsh xapk xll`.split(/\s+/),
);

/** How big a file is once it is sealed. */
export const sealedSize = (size: number) => size + Math.ceil(size / PLAIN) * TAG;

const notHere = () => new MessageError('This file is not on this phone.');
const unexpected = () => new MessageError('The other device sent something unexpected.');

/** Words for the person when the storage is the problem. */
function storageError(err: unknown): Error {
  if (err instanceof MessageError) return err;
  const full = /ENOSPC|no space/i.test(String(err)) || Paths.availableDiskSpace < 5 * 1024 * 1024;
  return new MessageError(full ? 'There is not enough space on the phone.' : 'The file could not be saved.');
}

function remove(file: File | Directory): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // The next tidying up tries it again.
  }
}

const openDir = () => new Directory(Paths.cache, 'open');

/** The files of one user. */
export class FileStore {
  private readonly dir: Directory;
  /** How much of each arriving file was checked. */
  private readonly checked = new Map<string, number>();
  private readonly copies = new Map<string, Promise<string>>();

  constructor(username: string) {
    this.dir = new Directory(Paths.document, 'files', username);
    this.dir.create({intermediates: true, idempotent: true} as never);
  }

  /** Ids come from the other person too, so only a real one becomes a file name. */
  private file(id: string, ending = ''): File {
    if (!/^[0-9a-fA-F-]{36}$/.test(id)) throw new MessageError('This file cannot be used.');
    return new File(this.dir, `${id}${ending}`);
  }

  // --- adding a file of this phone ----------------------------------------------

  /**
   * Seal a file under a new key of its own. Returns null when it was cancelled.
   */
  async add(
    source: File,
    onPart: (part: number) => void,
    cancelled: () => boolean,
  ): Promise<{id: string; key: Uint8Array; size: number} | null> {
    const id = uuidv4();
    const key = randomBytes(32);
    const unfinished = this.file(id, '.new');
    let size = 0;
    try {
      const from = source.open(FileMode.ReadOnly);
      try {
        const total = from.size ?? source.size;
        if (total > MAX_FILE_BYTES) throw new MessageError('Files can be up to 2 GB.');
        unfinished.create({overwrite: true});
        const to = unfinished.open(FileMode.WriteOnly);
        try {
          // The size that some apps tell is wrong, so only what is read counts.
          for (;;) {
            if (cancelled()) return null;
            const plain = await from.readBytes(PLAIN * BLOCKS);
            if (!plain.length) break;
            if (size % PLAIN !== 0 || size + plain.length > MAX_FILE_BYTES) {
              throw new MessageError('The file was changed while it was read.');
            }
            await to.writeBytes(this.seal(key, size / PLAIN, plain));
            size += plain.length;
            onPart(total ? Math.min(1, size / total) : 1);
          }
        } finally {
          to.close();
        }
      } finally {
        from.close();
      }
      unfinished.moveSync(this.file(id));
      return {id, key, size};
    } catch (err) {
      throw storageError(err);
    } finally {
      remove(this.file(id, '.new'));
    }
  }

  private seal(key: Uint8Array, first: number, plain: Uint8Array): Uint8Array {
    const blocks: Uint8Array[] = [];
    for (let at = 0; at < plain.length; at += PLAIN) {
      blocks.push(gcmSeal(key, blockNonce(first + at / PLAIN), plain.slice(at, at + PLAIN)));
    }
    return concatBytes(...blocks);
  }

  /** Open whole blocks, the first of which has the number `first`. */
  private open(key: Uint8Array, first: number, sealed: Uint8Array): Uint8Array[] {
    const blocks: Uint8Array[] = [];
    for (let at = 0; at < sealed.length; at += SEALED) {
      blocks.push(gcmOpen(key, blockNonce(first + at / SEALED), sealed.slice(at, at + SEALED)));
    }
    return blocks;
  }

  // --- exchanging a file with the other device ---------------------------------------

  /** Read a piece of a complete file as it is stored, to send it. */
  async readSealed(id: string, from: number, length: number): Promise<Uint8Array> {
    const file = this.file(id);
    if (!file.exists) throw notHere();
    const handle = file.open(FileMode.ReadOnly);
    try {
      handle.offset = from;
      return await handle.readBytes(length);
    } finally {
      handle.close();
    }
  }

  /**
   * How much of a file has arrived. After the app was closed in the middle, the end
   * may be broken, so everything is checked and only good blocks count.
   */
  async arrived(id: string, row: FileRow): Promise<number> {
    const part = this.file(id, '.part');
    let good = 0;
    if (part.exists) {
      const key = base64ToBytes(row.header.key);
      const total = sealedSize(row.header.size);
      const handle = part.open(FileMode.ReadOnly);
      try {
        while (good < total) {
          const length = Math.min(SEALED, total - good);
          const block = await handle.readBytes(length);
          if (block.length < length) break;
          this.open(key, good / SEALED, block);
          good += length;
        }
      } catch {
        // This block and what follows comes again.
      } finally {
        handle.close();
      }
    }
    this.checked.set(id, good);
    return good;
  }

  /** Add blocks from the other device, after checking every one of them. */
  async writeArrived(id: string, row: FileRow, from: number, sealed: Uint8Array): Promise<void> {
    const total = sealedSize(row.header.size);
    const after = from + sealed.length;
    const whole = after === total || (after < total && sealed.length % SEALED === 0);
    if (from !== this.checked.get(id) || !whole) throw unexpected();
    try {
      this.open(base64ToBytes(row.header.key), from / SEALED, sealed);
    } catch {
      throw unexpected();
    }
    try {
      const part = this.file(id, '.part');
      if (!part.exists) part.create();
      const handle = part.open(FileMode.ReadWrite);
      try {
        handle.offset = from;
        await handle.writeBytes(sealed);
      } finally {
        handle.close();
      }
      this.checked.set(id, after);
    } catch (err) {
      throw storageError(err);
    }
  }

  /** Everything has arrived: the file gets its final name. */
  finishArrived(id: string, row: FileRow): void {
    const part = this.file(id, '.part');
    if (this.checked.get(id) !== sealedSize(row.header.size)) throw new MessageError('The file is not complete.');
    try {
      // An empty file has no blocks.
      if (!part.exists) part.create();
      part.moveSync(this.file(id), {overwrite: true});
      this.checked.delete(id);
    } catch (err) {
      throw storageError(err);
    }
  }

  // --- using a file ----------------------------------------------------------------------

  /** Every readable piece of a file, one after the other. */
  async *pieces(id: string, row: FileRow): AsyncGenerator<Uint8Array> {
    const file = this.file(id);
    if (!file.exists) throw notHere();
    const key = base64ToBytes(row.header.key);
    const total = sealedSize(row.header.size);
    const handle = file.open(FileMode.ReadOnly);
    try {
      for (let at = 0; at < total; at += SEALED * BLOCKS) {
        const sealed = await handle.readBytes(Math.min(SEALED * BLOCKS, total - at));
        yield concatBytes(...this.open(key, at / SEALED, sealed));
      }
    } finally {
      handle.close();
    }
  }

  /** Write the original contents into a file that exists. */
  async export(id: string, row: FileRow, target: File): Promise<void> {
    try {
      const handle = target.open(FileMode.WriteOnly);
      try {
        for await (const piece of this.pieces(id, row)) await handle.writeBytes(piece);
      } finally {
        handle.close();
      }
    } catch (err) {
      remove(target);
      throw storageError(err);
    }
  }

  /** The address of a readable copy, for the screen or another app. */
  readable(id: string, row: FileRow): Promise<string> {
    let copy = this.copies.get(id);
    if (!copy) {
      copy = this.copy(id, row);
      this.copies.set(id, copy);
      copy.catch(() => this.copies.delete(id));
    }
    return copy;
  }

  private async copy(id: string, row: FileRow): Promise<string> {
    const folder = new Directory(openDir(), id);
    folder.create({intermediates: true, idempotent: true} as never);
    const target = new File(folder, safeName(row.name));
    target.create({overwrite: true});
    await this.export(id, row, target);
    return target.uri;
  }

  /** Nothing readable stays behind while the chat is locked. */
  removeCopies(): void {
    this.copies.clear();
    remove(openDir());
  }

  // --- tidying up ---------------------------------------------------------------------------

  /** Remove whatever there is of a file. */
  remove(id: string): void {
    for (const ending of ['', '.part', '.new']) remove(this.file(id, ending));
    this.checked.delete(id);
    if (this.copies.delete(id)) remove(new Directory(openDir(), id));
  }

  removeAll(): void {
    for (const entry of this.dir.list()) remove(entry);
    this.checked.clear();
    this.removeCopies();
  }

  /**
   * Make the folder and the database agree, once after the login: remove files without
   * a message, and return the ones that are missing.
   */
  tidy(known: Map<string, boolean>): string[] {
    this.removeCopies();
    const complete = new Set<string>();
    for (const entry of this.dir.list()) {
      const [id, ending] = entry.name.split('.');
      if (ending === 'new' || !known.has(id)) remove(entry);
      else if (!ending) complete.add(id);
    }
    return [...known].filter(([id, here]) => here && !complete.has(id)).map(([id]) => id);
  }
}

/** A name that is safe to use on any computer, whatever the other person sent. */
export function safeName(name: string): string {
  let clean = name
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"/\\|?*]/g, '_');
  const chars = Array.from(clean);
  if (chars.length > MAX_NAME_CHARS) {
    // Keep the ending, which says what kind of file it is.
    const dot = chars.lastIndexOf('.');
    const ending = dot >= 0 && chars.length - dot <= 20 ? chars.slice(dot) : [];
    clean = [...chars.slice(0, MAX_NAME_CHARS - ending.length), ...ending].join('');
  }
  clean = clean.trim().replace(/[. ]+$/, '');
  if (!clean) return 'file';
  // Names that Windows keeps for itself.
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*(\.|$)/i.test(clean) ? `_${clean}` : clean;
}

/** Whether a file may be opened from the chat. */
export function canOpen(name: string): boolean {
  const ending = /\.([^.]+)$/.exec(safeName(name))?.[1].toLowerCase();
  return ending !== undefined && !RISKY.has(ending);
}
