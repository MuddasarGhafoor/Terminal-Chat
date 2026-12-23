// Thin, strongly-typed wrapper around the Tauri IPC + event system.
// Every backend command and event is reached exclusively through here, so the
// rest of the UI never touches raw `invoke`/`listen` strings.

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  Bootstrap,
  ConnectionEvent,
  DevInfo,
  LoginResult,
  Message,
  PeerPresenceEvent,
  PeerStatus,
  PresenceState,
  StatusEvent,
} from "./types";

export const api = {
  getBootstrap: () => invoke<Bootstrap>("get_bootstrap"),

  login: (username: string, password: string) =>
    invoke<LoginResult>("login", { username, password }),

  listMessages: () => invoke<Message[]>("list_messages"),

  sendMessage: (content: string) => invoke<Message>("send_message", { content }),

  markRead: () => invoke<void>("mark_read"),

  setPresence: (presence: PresenceState) => invoke<void>("set_presence", { presence }),

  getPeerStatus: () => invoke<PeerStatus>("get_peer_status"),

  deleteChat: (password: string) => invoke<void>("delete_chat", { password }),

  getSetting: (key: string) => invoke<string | null>("get_setting", { key }),

  setSetting: (key: string, value: string) => invoke<void>("set_setting", { key, value }),

  getNotificationsEnabled: () => invoke<boolean>("get_notifications_enabled"),

  setNotificationsEnabled: (enabled: boolean) =>
    invoke<void>("set_notifications_enabled", { enabled }),

  getDevInfo: () => invoke<DevInfo>("get_dev_info"),

  reportShortcutPress: () => invoke<void>("report_shortcut_press"),
};

/** Event channel names emitted by the Rust backend. */
export const events = {
  TOGGLE_MODE: "tc:toggle-mode",
  MESSAGE: "tc:message",
  STATUS: "tc:status",
  CONNECTION: "tc:connection",
  PEER_PRESENCE: "tc:peer-presence",
} as const;

export const on = {
  toggleMode: (cb: () => void): Promise<UnlistenFn> =>
    listen(events.TOGGLE_MODE, () => cb()),

  message: (cb: (msg: Message) => void): Promise<UnlistenFn> =>
    listen<Message>(events.MESSAGE, (e) => cb(e.payload)),

  status: (cb: (evt: StatusEvent) => void): Promise<UnlistenFn> =>
    listen<StatusEvent>(events.STATUS, (e) => cb(e.payload)),

  connection: (cb: (evt: ConnectionEvent) => void): Promise<UnlistenFn> =>
    listen<ConnectionEvent>(events.CONNECTION, (e) => cb(e.payload)),

  peerPresence: (cb: (evt: PeerPresenceEvent) => void): Promise<UnlistenFn> =>
    listen<PeerPresenceEvent>(events.PEER_PRESENCE, (e) => cb(e.payload)),
};
