// Thin, strongly-typed wrapper around the Tauri IPC + event system.
// Every backend command and event is reached exclusively through here, so the
// rest of the UI never touches raw `invoke`/`listen` strings.

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  Bootstrap,
  ConnectionEvent,
  DeviceOptions,
  LoginResult,
  Message,
  MessagePage,
  NewAccounts,
  PanicKey,
  PeerPresenceEvent,
  PeerStatus,
  PresenceState,
  StatusEvent,
} from "./types";

/** The Rust backend. The screens use `api` below. */
export const backend = {
  getBootstrap: () => invoke<Bootstrap>("get_bootstrap"),

  login: (password: string) => invoke<LoginResult>("login", { password }),

  /** The chat listens for events; what is waiting can come in. */
  chatOpened: () => invoke<void>("chat_opened"),

  /** Seconds until the next password can be tried, and whether the PIN is enough. */
  loginState: () => invoke<{ wait: number; pin: boolean }>("login_state"),

  /** Set the PIN, or remove it with null. */
  setPin: (password: string, pin: string | null) => invoke<void>("set_pin", { password, pin }),

  changePassword: (current: string, next: string) =>
    invoke<void>("change_password", { current, new: next }),

  /** The newest messages, or the ones before `before`. */
  listMessages: (limit: number, before?: Message) =>
    invoke<MessagePage>("list_messages", {
      limit,
      beforeTimestamp: before?.timestamp ?? null,
      beforeId: before?.id ?? null,
    }),

  getMessages: (ids: string[]) => invoke<Message[]>("get_messages", { ids }),

  searchMessages: (query: string) => invoke<Message[]>("search_messages", { query }),

  sendMessage: (content: string) => invoke<Message>("send_message", { content }),

  editMessage: (id: string, content: string) =>
    invoke<Message>("edit_message", { id, content }),

  /** Returns what is left to show, or null when the message is gone here. */
  deleteMessage: (id: string, forEveryone: boolean) =>
    invoke<Message | null>("delete_message", { id, forEveryone }),

  /** An empty emoji takes the reaction back. */
  setReaction: (id: string, emoji: string) => invoke<Message>("set_reaction", { id, emoji }),

  setPinned: (id: string, pinned: boolean) => invoke<Message>("set_pinned", { id, pinned }),

  setStarred: (id: string, starred: boolean) => invoke<Message>("set_starred", { id, starred }),

  listPinned: () => invoke<Message[]>("list_marked", { pinned: true }),

  listStarred: () => invoke<Message[]>("list_marked", { pinned: false }),

  sendTyping: () => invoke<void>("send_typing"),

  setPresence: (presence: PresenceState) => invoke<void>("set_presence", { presence }),

  getPeerStatus: () => invoke<PeerStatus>("get_peer_status"),

  deleteChat: (password: string) => invoke<void>("delete_chat", { password }),

  getSetting: (key: string) => invoke<string | null>("get_setting", { key }),

  setSetting: (key: string, value: string) => invoke<void>("set_setting", { key, value }),

  getNotificationsEnabled: () => invoke<boolean>("get_notifications_enabled"),

  setNotificationsEnabled: (enabled: boolean) =>
    invoke<void>("set_notifications_enabled", { enabled }),

  getDeviceOptions: () => invoke<DeviceOptions>("get_device_options"),

  setCloseToTray: (enabled: boolean) => invoke<void>("set_close_to_tray", { enabled }),

  setLockWithSystem: (enabled: boolean) => invoke<void>("set_lock_with_system", { enabled }),

  setHideFromCapture: (enabled: boolean) => invoke<void>("set_hide_from_capture", { enabled }),

  setDecoyTerminal: (enabled: boolean) => invoke<void>("set_decoy_terminal", { enabled }),

  setAutoBackup: (enabled: boolean) => invoke<void>("set_auto_backup", { enabled }),

  setStartWithSystem: (enabled: boolean) => invoke<void>("set_start_with_system", { enabled }),

  setPanicKey: (key: PanicKey) => invoke<void>("set_panic_key", { key }),

  /** Begin to add a file; returns the id of its message. */
  addFile: (size: number) => invoke<string>("add_file", { size }),

  /** The next part, in whole blocks (see lib/sendFiles.ts). */
  addFilePart: (id: string, part: ArrayBuffer) => invoke<void>("add_file_part", part, { headers: { id } }),

  cancelFile: (id: string) => invoke<void>("cancel_file", { id }),

  sendFile: (file: { id: string; name: string; width?: number; height?: number; voice?: number; replyTo?: string }) =>
    invoke<Message>("send_file", file),

  /** Reaches the other app at once or not at all. */
  sendSignal: (text: string) => invoke<void>("send_signal", { text }),

  /** Files that should come here now, and how many bytes each has to move. */
  wantedFiles: () => invoke<{ id: string; total: number }[]>("wanted_files"),

  offeredFile: (id: string) =>
    invoke<{ known: boolean; here: boolean; paused: boolean; total: number }>("offered_file", { id }),

  readFile: (id: string, from: number, length: number) =>
    invoke<ArrayBuffer>("read_file", { id, from, length }),

  arrivedBytes: (id: string) => invoke<number>("arrived_bytes", { id }),

  writeFile: (id: string, from: number, part: Uint8Array) =>
    invoke<void>("write_file", part, { headers: { id, from: String(from) } }),

  finishFile: (id: string) => invoke<void>("finish_file", { id }),

  setFileStep: (id: string, step: "go" | "hold" | "gone") => invoke<void>("set_file_step", { id, step }),

  /** Ask where to save a file; null when the person changed their mind. */
  saveFile: (id: string) => invoke<string | null>("save_file", { id }),

  /** Open a file with its program. */
  openFile: (id: string) => invoke<void>("open_file", { id }),

  /** All messages with files, the newest first. */
  listFiles: () => invoke<Message[]>("list_files"),

  /** Remove files from this computer; returns how many. */
  removeFiles: (ids: string[]) => invoke<number>("remove_files", { ids }),

  openLink: (url: string) => invoke<void>("open_link", { url }),

  /** Save an encrypted backup; returns the path of the file. */
  exportBackup: (password: string) => invoke<string>("export_backup", { password }),

  /** Add the messages of a backup; returns how many were new. */
  importBackup: (content: string, password: string) =>
    invoke<number>("import_backup", { content, password }),

  /** Save the chat for anyone to read; returns the folder. */
  exportChat: (password: string, text: string, files: { id: string; name: string }[]) =>
    invoke<string>("export_chat", { password, text, files }),

  /** Show the last saved file, the newest automatic backup or the log in the file manager. */
  showFile: (file: "saved" | "backup" | "log") => invoke<void>("show_file", { file }),

  /** Create both accounts; returns the folder with the files to hand out. */
  createAccounts: (accounts: NewAccounts) => invoke<string>("create_accounts", { accounts }),

  importSetup: (content: string) => invoke<void>("import_setup", { content }),

  /** The same, from a path that was typed. */
  importSetupFile: (path: string) => invoke<void>("import_setup_file", { path }),

  /** Close the window, or hide it when the app keeps running in the tray. */
  closeWindow: () => invoke<void>("close_window"),
};

/** The backend, or what takes its place while the demo is open (see demo.ts). */
export const api: typeof backend = { ...backend };

/** The text of a failed command. The backend words these for the user. */
export function errorText(err: unknown): string {
  return typeof err === "string" ? err : "Something went wrong.";
}

/** Event channel names emitted by the Rust backend. */
export const events = {
  LOCK: "tc:lock",
  MESSAGE: "tc:message",
  UPDATED: "tc:updated",
  STATUS: "tc:status",
  CONNECTION: "tc:connection",
  PEER_PRESENCE: "tc:peer-presence",
  TYPING: "tc:typing",
  WAITING: "tc:waiting",
  SIGNAL: "tc:signal",
} as const;

export const backendEvents = {
  /** The window was closed to the tray, or the panic key was pressed. */
  lock: (cb: () => void): Promise<UnlistenFn> => listen(events.LOCK, () => cb()),

  /** A stored message was edited, deleted, reacted to or pinned. */
  updated: (cb: (msg: Message) => void): Promise<UnlistenFn> =>
    listen<Message>(events.UPDATED, (e) => cb(e.payload)),

  message: (cb: (msg: Message) => void): Promise<UnlistenFn> =>
    listen<Message>(events.MESSAGE, (e) => cb(e.payload)),

  status: (cb: (evt: StatusEvent) => void): Promise<UnlistenFn> =>
    listen<StatusEvent>(events.STATUS, (e) => cb(e.payload)),

  connection: (cb: (evt: ConnectionEvent) => void): Promise<UnlistenFn> =>
    listen<ConnectionEvent>(events.CONNECTION, (e) => cb(e.payload)),

  peerPresence: (cb: (evt: PeerPresenceEvent) => void): Promise<UnlistenFn> =>
    listen<PeerPresenceEvent>(events.PEER_PRESENCE, (e) => cb(e.payload)),

  /** The other person is typing right now. */
  typing: (cb: () => void): Promise<UnlistenFn> => listen(events.TYPING, () => cb()),

  /** The other app wants to connect directly. */
  signal: (cb: (text: string) => void): Promise<UnlistenFn> =>
    listen<string>(events.SIGNAL, (e) => cb(e.payload)),

  /** How many messages wait because the relay is full; 0 when none do any more. */
  waiting: (cb: (count: number) => void): Promise<UnlistenFn> =>
    listen<number>(events.WAITING, (e) => cb(e.payload)),
};

/** Like `api`: what the demo says, while it is open. */
export const on: typeof backendEvents = { ...backendEvents };
