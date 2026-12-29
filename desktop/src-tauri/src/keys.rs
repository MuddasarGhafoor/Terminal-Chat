//! Keys that change, so that one stolen key does not open old messages.
//!
//! Every device makes a new X25519 key each day and announces the public half to all
//! devices of both people. A message is sealed under a random key of its own, and that
//! key is wrapped once for every device that should read it. Replaced private keys are
//! deleted after a week; from then on nobody can open what was sealed for them, not
//! even with the permanent keys of both people.
//!
//! The permanent conversation key (see `crypto.rs`) takes part in every wrap. It proves
//! that a message comes from one of the two people, but it opens nothing by itself.
//!
//! ```text
//! envelope.nonce       "v2"
//! envelope.ciphertext  one-time public key (32) | number of devices (1)
//!                      | per device: id of its key (8), wrapped message key (48)
//!                      | nonce (12) | sealed text
//! ```
//!
//! Until a device has announced a key, it can only be written to with the conversation
//! key itself. That happens at most once, before both apps have been online together,
//! and never again afterwards. A device that finds no wrap for itself (it is new, or was
//! away for long) asks for the message again, see `Control::AskAgain`.
//!
//! Must stay identical to `mobile/src/core/keys.ts`.

use hkdf::Hkdf;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use tracing::warn;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

use crate::crypto;
use crate::db::Store;
use crate::error::{AppError, AppResult};

/// What `envelope.nonce` says for a message sealed this way.
pub const SEALED_V2: &str = "v2";

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
/// A device replaces its key after this time.
const RENEW_AFTER: i64 = DAY_MS;
/// Replaced keys still open what was on its way.
const KEEP_REPLACED: i64 = 7 * DAY_MS;
/// A device that has announced nothing for this long is no longer written to, when the
/// person has a newer one. The relay stops waiting for it after 30 days.
const FORGET_DEVICE: i64 = 35 * DAY_MS;
/// Nobody has more devices than this.
const MAX_DEVICES: usize = 8;

const PUBLIC: usize = 32;
const KEY_ID: usize = 8;
const WRAPPED: usize = 32 + 16;
const NONCE: usize = 12;

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS own_keys (
    id          TEXT PRIMARY KEY,
    secret      BLOB NOT NULL,     -- sealed with the database key
    created_at  INTEGER NOT NULL,
    replaced_at INTEGER            -- NULL for the one in use
) STRICT;

CREATE TABLE IF NOT EXISTS device_keys (
    device     TEXT PRIMARY KEY,
    username   TEXT NOT NULL,
    key_id     TEXT NOT NULL,
    public_key BLOB NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
";

/// What a device tells the others about its key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Announcement {
    pub id: String,
    /// The public half, in base64.
    pub key: String,
    pub at: i64,
    /// This device knows no other one yet and wants to hear from them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ask: bool,
}

fn random_id() -> String {
    hex::encode(&crypto::random_salt()[..KEY_ID])
}

fn secret_aad(id: &str) -> Vec<u8> {
    format!("key|{id}").into_bytes()
}

fn seal_secret(db_key: &[u8; 32], id: &str, secret: &[u8; 32]) -> AppResult<Vec<u8>> {
    let (mut blob, sealed) = crypto::aead_encrypt(db_key, secret, &secret_aad(id))?;
    blob.extend(sealed);
    Ok(blob)
}

fn open_secret(db_key: &[u8; 32], id: &str, blob: &[u8]) -> AppResult<Zeroizing<[u8; 32]>> {
    let (nonce, sealed) = blob.split_at(blob.len().min(NONCE));
    let secret = Zeroizing::new(crypto::aead_decrypt(db_key, nonce, sealed, &secret_aad(id))?);
    let secret: [u8; 32] = secret.as_slice().try_into().map_err(|_| AppError::Crypto("wrong key length".into()))?;
    Ok(Zeroizing::new(secret))
}

fn own_secret(store: &Store, id: &str) -> AppResult<Option<StaticSecret>> {
    let blob: Option<Vec<u8>> = store
        .conn
        .query_row("SELECT secret FROM own_keys WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?;
    blob.map(|blob| Ok(StaticSecret::from(*open_secret(&store.key, id, &blob)?))).transpose()
}

/// The key of this device that is in use, to tell the others about it.
pub fn announcement(store: &Store) -> AppResult<Option<Announcement>> {
    let current: Option<(String, i64)> = store
        .conn
        .query_row("SELECT id, created_at FROM own_keys WHERE replaced_at IS NULL", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let Some((id, at)) = current else { return Ok(None) };
    let Some(secret) = own_secret(store, &id)? else { return Ok(None) };
    let alone: bool = store.conn.query_row("SELECT COUNT(*) = 0 FROM device_keys", [], |r| r.get(0))?;
    Ok(Some(Announcement {
        id,
        key: crypto::b64_encode(PublicKey::from(&secret).as_bytes()),
        at,
        ask: alone,
    }))
}

/// Make a new key when it is time, and delete what is no longer needed. Returns true
/// when the others have to hear about a new key.
pub fn renew(store: &Store, now: i64) -> AppResult<bool> {
    // A clock that was set back must not keep keys forever.
    store.conn.execute("DELETE FROM own_keys WHERE replaced_at IS NOT NULL AND ABS(?1 - replaced_at) > ?2", params![
        now,
        KEEP_REPLACED
    ])?;
    // The last known device of a person stays, so nobody is written to with the
    // conversation key again.
    store.conn.execute(
        "DELETE FROM device_keys WHERE created_at < ?1 AND EXISTS
           (SELECT 1 FROM device_keys AS newer
            WHERE newer.username = device_keys.username AND newer.created_at > device_keys.created_at)",
        params![now - FORGET_DEVICE],
    )?;

    let current: Option<i64> = store
        .conn
        .query_row("SELECT created_at FROM own_keys WHERE replaced_at IS NULL", [], |r| r.get(0))
        .optional()?;
    if current.is_some_and(|at| (now - at).abs() < RENEW_AFTER) {
        return Ok(false);
    }
    let id = random_id();
    let secret = crypto::random_key();
    let sealed = seal_secret(&store.key, &id, &secret)?;
    let tx = store.conn.unchecked_transaction()?;
    tx.execute("UPDATE own_keys SET replaced_at = ?1 WHERE replaced_at IS NULL", params![now])?;
    tx.execute("INSERT INTO own_keys(id, secret, created_at) VALUES(?1, ?2, ?3)", params![id, sealed, now])?;
    tx.commit()?;
    Ok(true)
}

/// Remember the key another device announced. Returns true when that device should
/// hear about ours: it is new here, or it asks.
pub fn learn(store: &Store, username: &str, device: &str, new: &Announcement) -> AppResult<bool> {
    let public = crypto::parse_public_key(&new.key)?;
    if hex::decode(&new.id).map_or(true, |id| id.len() != KEY_ID) {
        return Err(AppError::Crypto("invalid key id".into()));
    }
    let known: bool = store.conn.query_row(
        "SELECT COUNT(*) > 0 FROM device_keys WHERE device = ?1",
        params![device],
        |r| r.get(0),
    )?;
    store.conn.execute(
        "INSERT INTO device_keys(device, username, key_id, public_key, created_at) VALUES(?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(device) DO UPDATE SET username = excluded.username, key_id = excluded.key_id,
                public_key = excluded.public_key, created_at = excluded.created_at
         WHERE excluded.created_at >= device_keys.created_at",
        params![device, username, new.id, public.as_bytes().as_slice(), new.at],
    )?;
    store.conn.execute(
        "DELETE FROM device_keys WHERE username = ?1 AND device NOT IN
           (SELECT device FROM device_keys WHERE username = ?1 ORDER BY created_at DESC LIMIT ?2)",
        params![username, MAX_DEVICES as i64],
    )?;
    Ok(!known || new.ask)
}

/// Every private key again under a new database key (see `db::change_key`).
pub fn reseal(conn: &Connection, old: &[u8; 32], new: &[u8; 32]) -> AppResult<()> {
    let rows: Vec<(String, Vec<u8>)> = conn
        .prepare("SELECT id, secret FROM own_keys")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (id, blob) in rows {
        match open_secret(old, &id, &blob) {
            Ok(secret) => {
                conn.execute("UPDATE own_keys SET secret = ?1 WHERE id = ?2", params![seal_secret(new, &id, &secret)?, id])?;
            }
            // It could not be used before either. The next one replaces it.
            Err(e) => {
                warn!("dropping an unreadable key: {e}");
                conn.execute("DELETE FROM own_keys WHERE id = ?1", params![id])?;
            }
        }
    }
    Ok(())
}

/// The devices to seal a message for: those of the other person, and our own others.
/// None until a device of the other person has announced a key.
fn recipients(conn: &Connection, peer: &str) -> AppResult<Option<Vec<(String, PublicKey)>>> {
    let rows: Vec<(String, String, Vec<u8>)> = conn
        .prepare("SELECT username, key_id, public_key FROM device_keys ORDER BY device")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    if !rows.iter().any(|(username, ..)| username == peer) {
        return Ok(None);
    }
    let keys = rows.into_iter().filter_map(|(_, id, key)| {
        let key: [u8; PUBLIC] = key.try_into().ok()?;
        Some((id, PublicKey::from(key)))
    });
    Ok(Some(keys.collect()))
}

/// The key that wraps a message key for one device. It is only ever used once,
/// because every message has a one-time key of its own.
fn wrapping_key(conv_key: &[u8; 32], secret: &StaticSecret, public: &PublicKey, key_id: &str) -> AppResult<Zeroizing<[u8; 32]>> {
    let shared = secret.diffie_hellman(public);
    if !shared.was_contributory() {
        return Err(AppError::Crypto("invalid public key (low order point)".into()));
    }
    let mut key = Zeroizing::new([0u8; 32]);
    Hkdf::<Sha256>::new(Some(conv_key), shared.as_bytes())
        .expand(format!("wrap|{key_id}").as_bytes(), key.as_mut())
        .map_err(|_| AppError::Crypto("HKDF expansion failed".into()))?;
    Ok(key)
}

/// Seal one message. Returns what goes into the nonce and the ciphertext of the
/// envelope.
pub fn seal(conn: &Connection, conv_key: &[u8; 32], peer: &str, text: &[u8], aad: &[u8]) -> AppResult<(String, String)> {
    let Some(devices) = recipients(conn, peer)? else {
        let (nonce, sealed) = crypto::aead_encrypt(conv_key, text, aad)?;
        return Ok((crypto::b64_encode(&nonce), crypto::b64_encode(&sealed)));
    };
    let once = StaticSecret::from(*crypto::random_key());
    let message_key = crypto::random_key();
    let mut out = PublicKey::from(&once).as_bytes().to_vec();
    out.push(devices.len() as u8);
    for (id, public) in &devices {
        let wrapping = wrapping_key(conv_key, &once, public, id)?;
        out.extend(hex::decode(id).map_err(|_| AppError::Crypto("invalid key id".into()))?);
        out.extend(crypto::aead_seal_once(&wrapping, message_key.as_ref(), aad)?);
    }
    let (nonce, sealed) = crypto::aead_encrypt(&message_key, text, &[aad, &out].concat())?;
    out.extend(nonce);
    out.extend(sealed);
    Ok((SEALED_V2.into(), crypto::b64_encode(&out)))
}

#[derive(Debug, PartialEq, Eq)]
pub enum Opened {
    Text(Vec<u8>),
    /// It was sealed for other devices, or for a key that is gone.
    NotForThisDevice,
}

/// Open one message from its envelope. Anything that was changed on its way is an error.
pub fn open(store: &Store, conv_key: &[u8; 32], nonce: &str, ciphertext: &str, aad: &[u8]) -> AppResult<Opened> {
    let sealed = crypto::b64_decode(ciphertext)?;
    if nonce != SEALED_V2 {
        return crypto::aead_decrypt(conv_key, &crypto::b64_decode(nonce)?, &sealed, aad).map(Opened::Text);
    }
    let broken = || AppError::Crypto("the message is damaged".into());
    let public: [u8; PUBLIC] = sealed.get(..PUBLIC).and_then(|p| p.try_into().ok()).ok_or_else(broken)?;
    let count = *sealed.get(PUBLIC).ok_or_else(broken)? as usize;
    let head = PUBLIC + 1 + count * (KEY_ID + WRAPPED);
    if sealed.len() < head + NONCE {
        return Err(broken());
    }
    for wrap in sealed[PUBLIC + 1..head].chunks_exact(KEY_ID + WRAPPED) {
        let id = hex::encode(&wrap[..KEY_ID]);
        let Some(secret) = own_secret(store, &id)? else { continue };
        let wrapping = wrapping_key(conv_key, &secret, &PublicKey::from(public), &id)?;
        let key = Zeroizing::new(crypto::aead_open_once(&wrapping, &wrap[KEY_ID..], aad)?);
        let key: &[u8; 32] = key.as_slice().try_into().map_err(|_| broken())?;
        let (nonce, text) = sealed[head..].split_at(NONCE);
        return crypto::aead_decrypt(key, nonce, text, &[aad, &sealed[..head]].concat()).map(Opened::Text);
    }
    Ok(Opened::NotForThisDevice)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONV: [u8; 32] = [5; 32];
    const NOW: i64 = 1_800_000_000_000;

    fn device() -> Store {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        Store { conn, key: Zeroizing::new([9; 32]) }
    }

    /// Two devices that know each other.
    fn pair() -> (Store, Store) {
        let (a, b) = (device(), device());
        assert!(renew(&a, NOW).unwrap() && renew(&b, NOW).unwrap());
        assert!(learn(&b, "alpha", "a1", &announcement(&a).unwrap().unwrap()).unwrap());
        assert!(learn(&a, "beta", "b1", &announcement(&b).unwrap().unwrap()).unwrap());
        (a, b)
    }

    fn text(opened: Opened) -> Option<String> {
        match opened {
            Opened::Text(text) => Some(String::from_utf8(text).unwrap()),
            Opened::NotForThisDevice => None,
        }
    }

    #[test]
    fn a_message_opens_only_on_devices_it_is_for() {
        let (a, b) = pair();
        let (nonce, sealed) = seal(&a.conn, &CONV, "beta", b"hello", b"aad").unwrap();
        assert_eq!(nonce, SEALED_V2);
        assert_eq!(text(open(&b, &CONV, &nonce, &sealed, b"aad").unwrap()).as_deref(), Some("hello"));
        // The conversation key alone opens nothing, and it is needed too.
        let stranger = device();
        renew(&stranger, NOW).unwrap();
        assert_eq!(open(&stranger, &CONV, &nonce, &sealed, b"aad").unwrap(), Opened::NotForThisDevice);
        assert!(open(&b, &[6; 32], &nonce, &sealed, b"aad").is_err());
        assert!(open(&b, &CONV, &nonce, &sealed, b"other").is_err());
    }

    #[test]
    fn a_changed_message_is_refused() {
        let (a, b) = pair();
        let (nonce, sealed) = seal(&a.conn, &CONV, "beta", b"hello", b"aad").unwrap();
        let sealed = crypto::b64_decode(&sealed).unwrap();
        for at in [0, 50, 95, sealed.len() - 1] {
            let mut bad = sealed.clone();
            bad[at] ^= 1;
            assert!(open(&b, &CONV, &nonce, &crypto::b64_encode(&bad), b"aad").is_err(), "byte {at}");
        }
        for length in [0, 32, 33, 60, 95] {
            assert!(open(&b, &CONV, &nonce, &crypto::b64_encode(&sealed[..length]), b"aad").is_err());
        }
    }

    #[test]
    fn without_a_known_device_the_conversation_key_is_used() {
        let (a, b) = (device(), device());
        renew(&a, NOW).unwrap();
        // Another device of the same person is not enough.
        learn(&a, "alpha", "a2", &{ renew(&b, NOW).unwrap(); announcement(&b).unwrap().unwrap() }).unwrap();
        let (nonce, sealed) = seal(&a.conn, &CONV, "beta", b"first", b"aad").unwrap();
        assert_ne!(nonce, SEALED_V2);
        assert_eq!(text(open(&device(), &CONV, &nonce, &sealed, b"aad").unwrap()).as_deref(), Some("first"));
    }

    #[test]
    fn keys_change_every_day_and_old_ones_disappear() {
        let (a, b) = pair();
        let old = seal(&a.conn, &CONV, "beta", b"old", b"aad").unwrap();
        assert!(!renew(&b, NOW + DAY_MS - 1).unwrap());
        assert!(renew(&b, NOW + DAY_MS).unwrap());
        // What was on its way still opens, also for a device that knows only the old key.
        assert_eq!(text(open(&b, &CONV, &old.0, &old.1, b"aad").unwrap()).as_deref(), Some("old"));
        let second = announcement(&b).unwrap().unwrap();
        assert!(!learn(&a, "beta", "b1", &second).unwrap());
        // An older announcement that arrives late changes nothing.
        learn(&a, "beta", "b1", &Announcement { at: NOW - 1, ..announcement(&a).unwrap().unwrap() }).unwrap();
        let new = seal(&a.conn, &CONV, "beta", b"new", b"aad").unwrap();
        assert_eq!(text(open(&b, &CONV, &new.0, &new.1, b"aad").unwrap()).as_deref(), Some("new"));

        renew(&b, NOW + 9 * DAY_MS).unwrap();
        assert_eq!(open(&b, &CONV, &old.0, &old.1, b"aad").unwrap(), Opened::NotForThisDevice);
        // The one after it was in use until just now.
        assert_eq!(text(open(&b, &CONV, &new.0, &new.1, b"aad").unwrap()).as_deref(), Some("new"));
        let left: i64 = b.conn.query_row("SELECT COUNT(*) FROM own_keys", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 2);
    }

    #[test]
    fn a_device_that_stays_away_is_not_written_to() {
        let (a, _) = pair();
        let later = NOW + FORGET_DEVICE + 1;
        renew(&a, later).unwrap();
        // Better a key nobody uses any more than the conversation key.
        assert_eq!(recipients(&a.conn, "beta").unwrap().unwrap().len(), 1);
        let second = device();
        renew(&second, later).unwrap();
        learn(&a, "beta", "b2", &announcement(&second).unwrap().unwrap()).unwrap();
        assert_eq!(recipients(&a.conn, "beta").unwrap().unwrap().len(), 2);
        renew(&a, later).unwrap();
        assert_eq!(recipients(&a.conn, "beta").unwrap().unwrap().len(), 1);
    }

    #[test]
    fn keys_survive_a_new_password() {
        let (a, mut b) = pair();
        let (nonce, sealed) = seal(&a.conn, &CONV, "beta", b"hello", b"aad").unwrap();
        reseal(&b.conn, &b.key, &[1; 32]).unwrap();
        assert!(open(&b, &CONV, &nonce, &sealed, b"aad").is_err());
        b.key = Zeroizing::new([1; 32]);
        assert_eq!(text(open(&b, &CONV, &nonce, &sealed, b"aad").unwrap()).as_deref(), Some("hello"));
    }

    /// A device whose key never changes, the same as in mobile/test/keys.test.ts.
    fn fixed_device(id: &str) -> Store {
        let store = device();
        let sealed = seal_secret(&store.key, id, &[7; 32]).unwrap();
        store.conn.execute("INSERT INTO own_keys(id, secret, created_at) VALUES(?1, ?2, ?3)", params![id, sealed, NOW]).unwrap();
        store
    }

    #[test]
    fn a_message_of_the_phone_opens() {
        let b = fixed_device("0102030405060708");
        assert_eq!(text(open(&b, &CONV, SEALED_V2, FROM_PHONE, b"aad").unwrap()).as_deref(), Some("from the phone"));
    }

    /// Made by the test of the same name in keys.test.ts.
    const FROM_PHONE: &str = "8GYRoPn4oywQ1ko0Omal5ly75jxM7bh2RpJs5BV+ZSkBAQIDBAUGBwhaAYS/OmVo5r8yyDDZcMuVIIzRGxRWzyitzx\
        xd4c/WxZmc5+s1sOHJMqEnqCkBkb1eIlBmJrZQb1ctH6+jIVQ5WArgWZsI+lUeCH0Ll0LcVbOqnc7Tj1Uubkg=";
}
