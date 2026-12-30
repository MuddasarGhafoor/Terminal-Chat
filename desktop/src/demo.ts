// The demo in this app: a made-up friend (shared/demo.ts) takes the place of the
// backend for as long as the demo is open. The real account, if there is one, goes on
// behind it and is not touched.

import { createDemo, NOT_IN_DEMO, type Demo } from "@shared/demo";
import { api, backend, backendEvents, on } from "./api";
import type { DeviceOptions, LoginResult } from "./types";

/** Files stay in memory, so they cannot be as big as in the real app. */
const MAX_BYTES = 100 * 1024 ** 2;

const OPTIONS: DeviceOptions = {
  closeToTray: false,
  lockWithSystem: false,
  startWithSystem: false,
  hideFromCapture: false,
  decoyTerminal: false,
  autoBackup: false,
  lastBackup: null,
  panicKey: "Off",
  pin: false,
};

let demo: Demo | null = null;
/** Where the window finds the files, by the id of their message. */
const urls = new Map<string, string>();

export const inDemo = () => demo !== null;
export const demoFileUrl = (id: string) => urls.get(id);

type Events = typeof backendEvents;
type Listener = (payload: never) => void;

function events() {
  const listeners = new Map<string, Set<Listener>>();
  const listen = (event: string) => async (listener: Listener) => {
    const all = listeners.get(event) ?? new Set();
    listeners.set(event, all.add(listener));
    return () => void all.delete(listener);
  };
  const emit = (event: keyof Events) => (payload?: unknown) =>
    listeners.get(event)?.forEach((listener) => listener(payload as never));
  const on = Object.fromEntries(Object.keys(backendEvents).map((event) => [event, listen(event)])) as unknown as Events;
  // Closing the window locks the demo like the real chat.
  return { on: { ...on, lock: backendEvents.lock }, emit };
}

const missing = async (): Promise<never> => {
  throw NOT_IN_DEMO;
};
const nothing = async () => undefined;

function demoApi(demo: Demo): typeof backend {
  const settings = new Map([["auto_lock_minutes", "0"]]);
  let options = OPTIONS;
  let notifications = true;
  const set =
    <K extends keyof DeviceOptions>(name: K) =>
    async (value: DeviceOptions[K]) => {
      options = { ...options, [name]: value };
    };
  /** Files that are being added, part by part. */
  const added = new Map<string, ArrayBuffer[]>();

  return {
    ...demo,
    closeWindow: backend.closeWindow,
    openLink: backend.openLink,
    getBootstrap: backend.getBootstrap,

    chatOpened: nothing,
    sendTyping: nothing,
    setPresence: nothing,
    sendSignal: nothing,

    getSetting: async (key) => settings.get(key) ?? null,
    setSetting: async (key, value) => void settings.set(key, value),
    getNotificationsEnabled: async () => notifications,
    setNotificationsEnabled: async (enabled) => void (notifications = enabled),
    getDeviceOptions: async () => options,
    setCloseToTray: set("closeToTray"),
    setLockWithSystem: set("lockWithSystem"),
    setHideFromCapture: set("hideFromCapture"),
    setDecoyTerminal: set("decoyTerminal"),
    setStartWithSystem: set("startWithSystem"),
    setPanicKey: set("panicKey"),

    addFile: async (size) => {
      if (size > MAX_BYTES) throw "The demo takes files of up to 100 MB. The real app takes up to 2 GB.";
      const id = crypto.randomUUID();
      added.set(id, []);
      return id;
    },
    addFilePart: async (id, part) => void added.get(id)?.push(part),
    cancelFile: async (id) => void added.delete(id),
    sendFile: async ({ id, name, replyTo, ...info }) => {
      const content = new Blob(added.get(id));
      added.delete(id);
      urls.set(id, URL.createObjectURL(content));
      return demo.sendFile(id, name, { size: content.size, ...info }, replyTo ?? null);
    },

    // There is no account, and nothing leaves the window.
    login: missing,
    loginState: missing,
    setPin: missing,
    changePassword: missing,
    deleteChat: missing,
    setAutoBackup: missing,
    exportBackup: missing,
    importBackup: missing,
    exportChat: missing,
    showFile: missing,
    saveFile: missing,
    openFile: missing,
    createAccounts: missing,
    importSetup: missing,
    importSetupFile: missing,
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
  const { on: demoOn, emit } = events();
  demo = createDemo({
    uuid: () => crypto.randomUUID(),
    touch: false,
    fromBase64: (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
    keep: (id, _name, content) => urls.set(id, URL.createObjectURL(new Blob([content as BlobPart]))),
    drop: (id) => {
      URL.revokeObjectURL(urls.get(id) ?? "");
      urls.delete(id);
    },
    error: (text) => text,
    emit: { message: emit("message"), updated: emit("updated"), status: emit("status"), typing: emit("typing") },
  });
  Object.assign(api, demoApi(demo));
  Object.assign(on, demoOn);
  return { ...demo.session, look: {} };
}

/** Back to the real app. */
export function endDemo() {
  demo?.end();
  demo = null;
  Object.assign(api, backend);
  Object.assign(on, backendEvents);
}
