// TerminalChat binary entry point. Hides the console window on Windows
// release builds and delegates to the library crate.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    terminalchat_lib::run()
}
