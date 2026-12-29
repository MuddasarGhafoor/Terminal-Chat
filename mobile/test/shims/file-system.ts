// expo-file-system, as far as the app uses it.
import * as fs from 'node:fs';
import {basename, dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const FileMode = {ReadWrite: 'rw', ReadOnly: 'r', WriteOnly: 'w', Append: 'wa'} as const;

type Part = string | File | Directory;
const pathOf = (parts: Part[]) =>
  join(...parts.map(part => (typeof part === 'string' ? (part.startsWith('file:') ? fileURLToPath(part) : part) : part.path)));

class Entry {
  path: string;
  constructor(...parts: Part[]) {
    this.path = pathOf(parts);
  }
  get uri() {
    return pathToFileURL(this.path).href;
  }
  get name() {
    return basename(this.path);
  }
  get exists() {
    return fs.existsSync(this.path);
  }
  delete() {
    fs.rmSync(this.path, {recursive: true});
  }
}

export class File extends Entry {
  get size() {
    return this.exists ? fs.statSync(this.path).size : 0;
  }
  get contentUri() {
    return `content://test/${this.name}`;
  }
  create({overwrite, intermediates}: {overwrite?: boolean; intermediates?: boolean} = {}) {
    if (this.exists && !overwrite) throw new Error('it exists already');
    if (intermediates) fs.mkdirSync(dirname(this.path), {recursive: true});
    fs.writeFileSync(this.path, '');
  }
  moveSync(target: File, {overwrite}: {overwrite?: boolean} = {}) {
    if (target.exists && !overwrite) throw new Error('it exists already');
    fs.renameSync(this.path, target.path);
    this.path = target.path;
  }
  async write(text: string) {
    fs.writeFileSync(this.path, text);
  }
  async text() {
    return fs.readFileSync(this.path, 'utf8');
  }
  open(mode: string = FileMode.ReadWrite) {
    const fd = fs.openSync(this.path, mode === FileMode.ReadOnly ? 'r' : 'r+');
    let open = true;
    return {
      offset: 0,
      get size() {
        return fs.fstatSync(fd).size;
      },
      async readBytes(length: number) {
        const bytes = new Uint8Array(length);
        const read = fs.readSync(fd, bytes, 0, length, this.offset);
        this.offset += read;
        return bytes.slice(0, read);
      },
      async writeBytes(bytes: Uint8Array) {
        fs.writeSync(fd, bytes, 0, bytes.length, this.offset);
        this.offset += bytes.length;
      },
      close() {
        if (open) fs.closeSync(fd);
        open = false;
      },
    };
  }
}

export class Directory extends Entry {
  /** What the person chooses when they are asked for a folder. */
  static chosen: string | null = null;
  static async pickDirectoryAsync() {
    if (!Directory.chosen) throw new Error('cancelled');
    fs.mkdirSync(Directory.chosen, {recursive: true});
    return new Directory(Directory.chosen);
  }
  create({intermediates, idempotent}: {intermediates?: boolean; idempotent?: boolean} = {}) {
    if (this.exists && idempotent) return;
    fs.mkdirSync(this.path, {recursive: intermediates});
  }
  list(): (File | Directory)[] {
    return fs
      .readdirSync(this.path, {withFileTypes: true})
      .map(entry => new (entry.isDirectory() ? Directory : File)(this.path, entry.name));
  }
  createFile(name: string, _type: string | null) {
    const file = new File(this, name);
    file.create();
    return file;
  }
  createDirectory(name: string) {
    const directory = new Directory(this, name);
    directory.create();
    return directory;
  }
}

export const Paths = {
  get document() {
    return new Directory(process.env.PHONE_DIR!, 'documents');
  },
  get cache() {
    return new Directory(process.env.PHONE_DIR!, 'cache');
  },
  availableDiskSpace: 1e12,
};
