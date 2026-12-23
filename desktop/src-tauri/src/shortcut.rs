//! Global shortcut: CTRL + SHIFT + SPACE pressed three times quickly.
//!
//! The plugin fires once per SPACE press while CTRL+SHIFT are held. We keep
//! the timestamps of recent presses and emit a `tc:toggle-mode` event to the
//! frontend when three presses land inside a short window. The frontend owns
//! the state machine (terminal -> auth prompt, chat -> terminal instantly).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tracing::{info, warn};

/// All three presses must happen within this window.
const TRIPLE_PRESS_WINDOW: Duration = Duration::from_millis(1500);

/// Event name consumed by the frontend.
pub const TOGGLE_EVENT: &str = "tc:toggle-mode";

static PRESS_TIMES: Mutex<Vec<Instant>> = Mutex::new(Vec::new());
static REGISTERED: AtomicBool = AtomicBool::new(false);

/// Whether OS-level registration succeeded (drives the frontend fallback).
pub fn is_registered() -> bool {
    REGISTERED.load(Ordering::SeqCst)
}

/// Register the global shortcut. Failure (e.g. another app owns the combo)
/// is logged but not fatal: the frontend also listens for the same combo
/// while the window is focused, so the app remains usable.
pub fn register(app: &AppHandle) {
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
    let result = app.global_shortcut().on_shortcut(shortcut, |app, _shortcut, event| {
        if event.state() != ShortcutState::Pressed {
            return;
        }
        if register_press() {
            info!("triple CTRL+SHIFT+SPACE detected (global)");
            if let Err(e) = app.emit(TOGGLE_EVENT, ()) {
                warn!("failed to emit toggle event: {e}");
            }
        }
    });
    match result {
        Ok(()) => {
            REGISTERED.store(true, Ordering::SeqCst);
            info!("global shortcut CTRL+SHIFT+SPACE registered");
        }
        Err(e) => warn!("global shortcut registration failed ({e}); in-window fallback stays active"),
    }
}

/// Record one press; returns true when it completes a triple press.
pub fn register_press() -> bool {
    let now = Instant::now();
    let mut times = PRESS_TIMES.lock().expect("press-times lock");
    times.retain(|t| now.duration_since(*t) <= TRIPLE_PRESS_WINDOW);
    times.push(now);
    if times.len() >= 3 {
        times.clear();
        true
    } else {
        false
    }
}
