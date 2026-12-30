// The demo in this app: a made-up friend (shared/demo.ts) takes the place of the core for
// as long as the demo is open. The real account, if there is one, goes on behind it and is
// not touched.

import {Directory, File, Paths} from 'expo-file-system';
import {createDemo, NOT_IN_DEMO, type Demo} from '@shared/demo';
import {fileEnding} from '@shared/files';

import {api, backend, backendEvents, on, type LoginResult, type NewFile} from '../core/api';
import {MessageError} from '../core/errors';
import {DEFAULT_OPTIONS, type Options} from '../core/prefs';
import {applyHiding} from '../core/screen';
import {base64ToBytes} from './encoding';
import {uuidv4} from './rand';

/** A copy of every file is made, so they cannot be as big as in the real app. */
const MAX_BYTES = 100 * 1024 ** 2;

let demo: Demo | null = null;
/** The files, by the id of their message. */
const files = new Map<string, File>();

export const inDemo = () => demo !== null;

const folder = () => new Directory(Paths.cache, 'demo');
const fileFor = (id: string, name: string) => new File(folder(), [id, fileEnding(name)].filter(Boolean).join('.'));

/** Remove the files. The app can also have been closed in the middle of a demo. */
export function clearDemo(): void {
  files.clear();
  try {
    if (folder().exists) folder().delete();
  } catch {
    // Android clears it some day.
  }
}

type Events = typeof backendEvents;
type Listener = (payload: never) => void;

function events() {
  const listeners = new Map<string, Set<Listener>>();
  const listen = (event: string) => (listener: Listener) => {
    const all = listeners.get(event) ?? new Set();
    listeners.set(event, all.add(listener));
    return () => void all.delete(listener);
  };
  const emit = (event: keyof Events) => (payload?: unknown) =>
    listeners.get(event)?.forEach(listener => listener(payload as never));
  const names = Object.keys(backendEvents);
  return {on: Object.fromEntries(names.map(name => [name, listen(name)])) as unknown as Events, emit};
}

const missing = async (): Promise<never> => {
  throw new MessageError(NOT_IN_DEMO);
};
const nothing = () => undefined;

function demoApi(made: Demo): typeof backend {
  let options: Options = {
    ...DEFAULT_OPTIONS,
    // There is nothing to hide, and people like to show it.
    hideScreen: false,
    lockAfterMinutes: 0,
    background: false,
  };
  return {
    ...made,
    start: backend.start,
    bootstrap: backend.bootstrap,
    chatLocked: backend.chatLocked,
    setForeground: backend.setForeground,
    openLink: backend.openLink,

    chatOpened: nothing,
    sendTyping: nothing,
    setPresence: nothing,
    sendSignal: async () => undefined,

    options: () => options,
    setOption: async (name, value) => {
      options = {...options, [name]: value};
      if (name === 'hideScreen') await applyHiding(options.hideScreen);
    },
    unlockOptions: async () => ({pin: false, fingerprint: false, canUseFingerprint: false}),

    sendFile: async ({uri, name, ...info}: NewFile, replyTo, _cancelled, onPart) => {
      const source = new File(uri);
      if (source.size > MAX_BYTES) {
        throw new MessageError('The demo takes files of up to 100 MB. The real app takes up to 2 GB.');
      }
      const id = uuidv4();
      const copy = fileFor(id, name);
      await source.copy(copy);
      files.set(id, copy);
      onPart(1);
      return made.sendFile(id, name, {size: copy.size, ...info}, replyTo);
    },
    fileUri: async id => files.get(id)?.uri ?? missing(),

    // There is no account, and nothing leaves the app.
    importSetup: missing,
    loginState: missing,
    login: missing,
    loginWithFingerprint: missing,
    setPin: missing,
    setFingerprint: missing,
    changePassword: missing,
    deleteChat: missing,
    setAutoBackup: missing,
    exportBackup: missing,
    importBackup: missing,
    exportChat: missing,
    saveFile: missing,
    openFile: missing,
    wantedFiles: missing,
    offeredFile: missing,
    readFile: missing,
    arrivedBytes: missing,
    writeFile: missing,
    finishFile: missing,
    setFileStep: missing,
  };
}

/** Everything the chat does from here on is about the demo. */
export function startDemo(): LoginResult {
  clearDemo();
  folder().create({intermediates: true, idempotent: true});
  const {on: demoOn, emit} = events();
  demo = createDemo({
    uuid: uuidv4,
    touch: true,
    fromBase64: base64ToBytes,
    keep: (id, name, content) => {
      const file = fileFor(id, name);
      file.create({overwrite: true});
      file.writeSync(content);
      files.set(id, file);
    },
    drop: id => {
      const file = files.get(id);
      files.delete(id);
      if (file?.exists) file.delete();
    },
    error: text => new MessageError(text),
    emit: {message: emit('message'), updated: emit('updated'), status: emit('status'), typing: emit('typing')},
  });
  Object.assign(api, demoApi(demo));
  Object.assign(on, demoOn);
  void applyHiding(false);
  return demo.session;
}

/** Back to the real app. */
export function endDemo(): void {
  demo?.end();
  demo = null;
  clearDemo();
  Object.assign(api, backend);
  Object.assign(on, backendEvents);
  void applyHiding();
}
