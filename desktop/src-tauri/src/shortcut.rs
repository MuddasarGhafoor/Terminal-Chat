//! The panic key, which locks the chat with one press, also while another
//! program is in front.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tracing::warn;

use crate::settings::PanicKey;
use crate::window::LOCK_EVENT;

/// The panic key that is registered right now.
static PANIC: Mutex<Option<Shortcut>> = Mutex::new(None);

/// Listen for the panic key, or stop listening. It is taken from other programs
/// only while the chat is open, since there is nothing to lock otherwise. When
/// another program owns the key, the window itself still reacts to it.
pub fn watch_panic_key(app: &AppHandle, key: PanicKey, chat_open: bool) {
    let code = match key {
        PanicKey::Off => None,
        PanicKey::F6 => Some(Code::F6),
        PanicKey::F7 => Some(Code::F7),
        PanicKey::F8 => Some(Code::F8),
        PanicKey::F9 => Some(Code::F9),
        PanicKey::Pause => Some(Code::Pause),
    };
    let wanted = code.filter(|_| chat_open).map(|code| Shortcut::new(None, code));
    let mut current = PANIC.lock().expect("panic-key lock");
    if *current == wanted {
        return;
    }
    if let Some(old) = current.take() {
        if let Err(e) = app.global_shortcut().unregister(old) {
            warn!("cannot release the panic key: {e}");
        }
    }
    let Some(shortcut) = wanted else { return };
    let result = app.global_shortcut().on_shortcut(shortcut, |app, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            let _ = app.emit(LOCK_EVENT, ());
        }
    });
    match result {
        Ok(()) => *current = Some(shortcut),
        Err(e) => warn!("the panic key works only in the window: {e}"),
    }
}
