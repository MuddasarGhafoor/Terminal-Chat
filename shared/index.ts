// @terminalchat/shared - framework-agnostic code shared by the desktop and
// mobile clients. Everything here is pure TypeScript (no React, no Node, no
// Tauri, no React Native), so it can be imported unchanged by either app.
//
// The message-text helpers in particular MUST stay identical across clients:
// the reply reference is embedded in the encrypted message content with exact
// byte-level delimiters, so both clients have to encode and parse it the same
// way for replies to render correctly on every device.

export * from "./messageText";
