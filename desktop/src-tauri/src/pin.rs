//! A short PIN for a chat that was only locked.
//!
//! The first login after the app starts always needs the password, because the password
//! is what opens the database. From then on the chat is only locked on the screen, and
//! the PIN is enough to see it again. After a few wrong ones the password is needed.
//!
//! The PIN is stored sealed with the key of the database, so somebody who copies the
//! disk learns nothing from it.

use std::sync::atomic::Ordering;

use rusqlite::{params, Connection};

use crate::crypto;
use crate::db::{self, Store};
use crate::error::{AppError, AppResult};
use crate::state::Session;

const SETTING: &str = "pin";
/// Wrong ones in a row before the password is needed.
const TRIES: u32 = 5;

/// Four to eight digits. A password is always longer, so the two cannot be mixed up.
pub fn is_pin(text: &str) -> bool {
    (4..=8).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit())
}

/// Set the PIN, or remove it.
pub fn set(store: &Store, pin: Option<&str>) -> AppResult<()> {
    match pin {
        None => {
            store.conn.execute("DELETE FROM settings WHERE key = ?1", params![SETTING])?;
            Ok(())
        }
        Some(pin) if is_pin(pin) => save(&store.conn, &store.key, pin),
        Some(_) => Err(AppError::InvalidInput("A PIN has 4 to 8 digits.".into())),
    }
}

fn save(conn: &Connection, db_key: &[u8; 32], pin: &str) -> AppResult<()> {
    let (nonce, sealed) = crypto::aead_encrypt(db_key, pin.as_bytes(), SETTING.as_bytes())?;
    db::set_setting(conn, SETTING, &crypto::b64_encode(&[nonce, sealed].concat()))
}

fn read(conn: &Connection, db_key: &[u8; 32]) -> AppResult<Option<Vec<u8>>> {
    let Some(saved) = db::get_setting(conn, SETTING)? else { return Ok(None) };
    let saved = crypto::b64_decode(&saved)?;
    let (nonce, sealed) = saved.split_at(saved.len().min(12));
    crypto::aead_decrypt(db_key, nonce, sealed, SETTING.as_bytes()).map(Some)
}

/// The same PIN under a new database key (see `db::change_key`).
pub fn reseal(conn: &Connection, old: &[u8; 32], new: &[u8; 32]) -> AppResult<()> {
    match read(conn, old) {
        Ok(Some(pin)) => save(conn, new, &String::from_utf8_lossy(&pin)),
        Ok(None) => Ok(()),
        // It could not be used before either.
        Err(_) => Ok(conn.execute("DELETE FROM settings WHERE key = ?1", params![SETTING]).map(|_| ())?),
    }
}

pub fn is_set(session: &Session) -> bool {
    let store = session.db.lock().expect("db lock");
    db::get_setting(&store.conn, SETTING).is_ok_and(|pin| pin.is_some())
}

/// Whether the PIN opens the chat right now.
pub fn is_ready(session: &Session) -> bool {
    session.wrong_pins.load(Ordering::SeqCst) < TRIES && is_set(session)
}

pub fn password_was_right(session: &Session) {
    session.wrong_pins.store(0, Ordering::SeqCst);
}

/// Compare what was typed. Callers make sure that only one is tried at a time.
pub fn check(session: &Session, typed: &str) -> AppResult<()> {
    let right = {
        let store = session.db.lock().expect("db lock");
        read(&store.conn, &store.key)?.is_some_and(|pin| pin == typed.as_bytes())
    };
    if right {
        session.wrong_pins.store(0, Ordering::SeqCst);
        return Ok(());
    }
    let wrong = session.wrong_pins.fetch_add(1, Ordering::SeqCst) + 1;
    Err(AppError::InvalidInput(match TRIES.saturating_sub(wrong) {
        0 => "Wrong PIN. Enter your password now.".into(),
        1 => "Wrong PIN. You can try it once more.".into(),
        left => format!("Wrong PIN. You can try it {left} more times."),
    }))
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, AtomicU32};
    use std::sync::Mutex;

    use zeroize::Zeroizing;

    use super::*;

    fn session() -> Session {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;").unwrap();
        Session {
            username: "alpha".into(),
            peer_username: "beta".into(),
            db: Mutex::new(Store { conn, key: Zeroizing::new([7; 32]) }),
            files: Default::default(),
            conv_key: Zeroizing::new([5; 32]),
            opened: AtomicBool::new(false),
            wrong_pins: AtomicU32::new(0),
        }
    }

    #[test]
    fn a_few_wrong_ones_end_it_until_the_password() {
        let session = session();
        assert!(!is_ready(&session));
        assert!(check(&session, "1234").is_err());
        password_was_right(&session);
        for bad in ["123", "123456789", "12a4", "", "١٢٣٤"] {
            assert!(set(&session.db.lock().unwrap(), Some(bad)).is_err());
        }
        set(&session.db.lock().unwrap(), Some("4821")).unwrap();
        for _ in 0..TRIES - 1 {
            assert!(check(&session, "0000").is_err());
        }
        check(&session, "4821").unwrap();
        for _ in 0..TRIES {
            assert!(is_ready(&session));
            assert!(check(&session, "4822").is_err());
        }
        assert!(!is_ready(&session));
        password_was_right(&session);
        assert!(is_ready(&session));
        set(&session.db.lock().unwrap(), None).unwrap();
        assert!(!is_ready(&session));
    }

    #[test]
    fn it_is_not_readable_and_survives_a_new_password() {
        let session = session();
        let mut store = session.db.lock().unwrap();
        set(&store, Some("48213")).unwrap();
        assert!(!db::get_setting(&store.conn, SETTING).unwrap().unwrap().contains("48213"));
        reseal(&store.conn, &[7; 32], &[8; 32]).unwrap();
        assert!(read(&store.conn, &store.key).is_err());
        store.key = Zeroizing::new([8; 32]);
        drop(store);
        check(&session, "48213").unwrap();
    }
}
