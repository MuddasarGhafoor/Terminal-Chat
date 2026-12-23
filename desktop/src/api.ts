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
  PeerPresenceEvent,
  PeerStatus,
  PresenceState,
  StatusEvent,
} from "./types";

export const api = {
  getBootstrap: () => invoke<Bootstrap>("get_bootstrap"),

  login: (username: string, password: string) =>
    invoke<LoginResult>("login", { username, password }),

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

  setStartWithSystem: (enabled: boolean) => invoke<void>("set_start_with_system", { enabled }),

  openLink: (url: string) => invoke<void>("open_link", { url }),

  /** Save an encrypted backup; returns the path of the file. */
  exportBackup: (password: string) => invoke<string>("export_backup", { password }),

  /** Add the messages of a backup; returns how many were new. */
  importBackup: (content: string, password: string) =>
    invoke<number>("import_backup", { content, password }),

  /** Show the last file this app saved in the file manager. */
  showSavedFile: () => invoke<void>("show_saved_file"),

  /** Create both accounts; returns the folder with the files to hand out. */
  createAccounts: (accounts: NewAccounts) => invoke<string>("create_accounts", { accounts }),

  importSetup: (content: string) => invoke<void>("import_setup", { content }),

  showWindow: () => invoke<void>("show_window"),

  reportShortcutPress: () => invoke<void>("report_shortcut_press"),
};

/** The text of a failed command. The backend words these for the user. */
export function errorText(err: unknown): string {
  return typeof err === "string" ? err : "Something went wrong.";
}

/** Event channel names emitted by the Rust backend. */
export const events = {
  TOGGLE_MODE: "tc:toggle-mode",
  LOCK: "tc:lock",
  MESSAGE: "tc:message",
  UPDATED: "tc:updated",
  STATUS: "tc:status",
  CONNECTION: "tc:connection",
  PEER_PRESENCE: "tc:peer-presence",
} as const;

export const on = {
  toggleMode: (cb: () => void): Promise<UnlistenFn> =>
    listen(events.TOGGLE_MODE, () => cb()),

  /** The window was closed to the tray. */
  lock: (cb: () => void): Promise<UnlistenFn> => listen(events.LOCK, () => cb()),

  /** A stored message was edited or deleted. */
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
};
