//! Shows on the taskbar and tray icons that there are new messages: how many,
//! never what they say.

use tauri::image::Image;
use tauri::{AppHandle, Manager};
use tracing::{debug, warn};

use crate::state::AppState;

/// What arrived while nobody was looking at the chat.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Unread {
    #[default]
    None,
    Some(u32),
    /// Messages wait at the relay. How many is not known before the login.
    Unknown,
}

impl Unread {
    fn and(self, more: Unread) -> Unread {
        match (self, more) {
            (Unread::Some(a), Unread::Some(b)) => Unread::Some(a + b),
            (Unread::None, x) | (x, Unread::None) => x,
            _ => Unread::Unknown,
        }
    }
}

pub fn add(app: &AppHandle, more: Unread) {
    set(app, |unread| unread.and(more));
}

/// The chat is being read.
pub fn clear(app: &AppHandle) {
    set(app, |_| Unread::None);
}

fn set(app: &AppHandle, change: impl FnOnce(Unread) -> Unread) {
    let unread = {
        let state = app.state::<AppState>();
        let mut unread = state.unread.lock().expect("state lock");
        let before = *unread;
        *unread = change(before);
        if *unread == before {
            return;
        }
        *unread
    };
    debug!("unread: {unread:?}");
    if let (Some(tray), Some(icon)) = (app.tray_by_id("main"), app.default_window_icon()) {
        let icon = if unread == Unread::None { icon.clone() } else { with_dot(icon) };
        if let Err(e) = tray.set_icon(Some(icon)) {
            warn!("cannot change the tray icon: {e}");
        }
    }
    show_on_taskbar(app);
}

/// Windows forgets this mark when the window is hidden, so it is also needed when
/// the window comes back.
pub fn show_on_taskbar(app: &AppHandle) {
    let unread = *app.state::<AppState>().unread.lock().expect("state lock");
    let Some(window) = app.get_webview_window("main") else { return };
    #[cfg(windows)]
    let result = window.set_overlay_icon(match unread {
        Unread::None => None,
        Unread::Some(count) => Some(number(Some(count))),
        Unread::Unknown => Some(number(None)),
    });
    #[cfg(not(windows))]
    let result = window.set_badge_count(match unread {
        Unread::None => None,
        Unread::Some(count) => Some(count.into()),
        Unread::Unknown => Some(1),
    });
    if let Err(e) = result {
        warn!("cannot show the number of new messages: {e}");
    }
}

const RED: [u8; 3] = [229, 57, 53];
const WHITE: [u8; 3] = [255, 255, 255];
/// Between the tray icon and the dot on it.
const EDGE: [u8; 3] = [11, 15, 20];

/// Lay a colour over one pixel.
fn blend(pixel: &mut [u8], color: [u8; 3], cover: f32) {
    let under = pixel[3] as f32 / 255.0;
    let alpha = cover + under * (1.0 - cover);
    if alpha <= 0.0 {
        return;
    }
    for (value, new) in pixel.iter_mut().zip(color) {
        *value = ((new as f32 * cover + *value as f32 * under * (1.0 - cover)) / alpha) as u8;
    }
    pixel[3] = (alpha * 255.0) as u8;
}

fn disc(rgba: &mut [u8], width: usize, (x, y): (f32, f32), radius: f32, color: [u8; 3]) {
    for (i, pixel) in rgba.chunks_exact_mut(4).enumerate() {
        let (dx, dy) = ((i % width) as f32 + 0.5 - x, (i / width) as f32 + 0.5 - y);
        blend(pixel, color, (radius - dx.hypot(dy) + 0.5).clamp(0.0, 1.0));
    }
}

/// The icon of the app with a dot in its lower right corner.
fn with_dot(icon: &Image) -> Image<'static> {
    let (width, height) = (icon.width(), icon.height());
    let mut rgba = icon.rgba().to_vec();
    let radius = width as f32 * 0.24;
    let center = (width as f32 - radius, height as f32 - radius);
    disc(&mut rgba, width as usize, center, radius * 1.3, EDGE);
    disc(&mut rgba, width as usize, center, radius, RED);
    Image::new_owned(rgba, width, height)
}

/// The digits and a plus, three pixels wide and five high.
const GLYPHS: [u16; 11] = [
    0b111_101_101_101_111,
    0b010_110_010_010_111,
    0b111_001_111_100_111,
    0b111_001_111_001_111,
    0b101_101_111_001_001,
    0b111_100_111_001_111,
    0b111_100_111_101_111,
    0b111_001_001_001_001,
    0b111_101_111_101_111,
    0b111_101_111_001_111,
    0b000_010_111_010_000,
];

/// A disc with the count, "9+" from ten on, or empty.
#[cfg_attr(not(windows), allow(dead_code))]
fn number(count: Option<u32>) -> Image<'static> {
    const SIZE: usize = 32;
    let mut rgba = vec![0; SIZE * SIZE * 4];
    disc(&mut rgba, SIZE, (SIZE as f32 / 2.0, SIZE as f32 / 2.0), SIZE as f32 / 2.0, RED);
    let (glyphs, scale) = match count {
        None => (vec![], 0),
        Some(n @ 0..=9) => (vec![n as usize], 4),
        Some(_) => (vec![9, 10], 3),
    };
    let left = (SIZE - (glyphs.len() * 4).saturating_sub(1) * scale) / 2;
    let top = (SIZE - 5 * scale) / 2;
    for (i, glyph) in glyphs.into_iter().enumerate() {
        for bit in (0..15).filter(|bit| GLYPHS[glyph] >> (14 - bit) & 1 == 1) {
            let (x, y) = (left + (i * 4 + bit % 3) * scale, top + bit / 3 * scale);
            for pixel in 0..scale * scale {
                let at = ((y + pixel / scale) * SIZE + x + pixel % scale) * 4;
                blend(&mut rgba[at..at + 4], WHITE, 1.0);
            }
        }
    }
    Image::new_owned(rgba, SIZE as u32, SIZE as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_only_what_is_known() {
        assert_eq!(Unread::None.and(Unread::Some(1)).and(Unread::Some(2)), Unread::Some(3));
        assert_eq!(Unread::Some(2).and(Unread::Unknown).and(Unread::Some(1)), Unread::Unknown);
    }

    #[test]
    fn draws_every_number_inside_the_icon() {
        let white = |count| number(count).rgba().chunks(4).filter(|p| p[..3] == WHITE && p[3] == 255).count();
        assert_eq!(white(None), 0);
        assert_eq!(white(Some(1)), 8 * 16);
        assert_eq!(white(Some(9)), 12 * 16);
        assert_eq!(white(Some(10)), (12 + 5) * 9);
        assert_eq!(white(Some(500)), white(Some(10)));
    }
}
