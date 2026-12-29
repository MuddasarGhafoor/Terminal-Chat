//! Cryptography for TerminalChat.
//!
//! * Login verification: Argon2id PHC hashes (constant-time verify).
//! * Key derivation: Argon2id (64 MiB, 3 passes) with purpose-specific
//!   random salts - one for the private-key encryption key, one for the
//!   local database key. The login hash uses its own PHC-embedded salt, so
//!   compromise of any single derived key never reveals the others.
//! * Identity: static X25519 keypairs, public halves pinned in the config
//!   of BOTH users (manual key distribution = mutual authentication, no
//!   trust-on-first-use). Private key at rest is AES-256-GCM encrypted.
//! * Transport (end-to-end): X25519 ECDH -> HKDF-SHA256 -> a 256-bit
//!   conversation key. It proves who wrote a message; what opens one are the
//!   keys of the devices, which change every day (see keys.rs). AES-256-GCM
//!   with AAD binding sender, recipient, message id and timestamp (prevents
//!   replay into a different context).
//! * Files: every file is sealed under a random key of its own, in numbered blocks
//!   (AES-256-GCM, the number is the nonce). The key travels inside the message
//!   that announces the file.
//! * Storage: message plaintext is sealed with AES-256-GCM under the
//!   database key before it ever reaches SQLite.

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, Key, KeyInit, Nonce};
use argon2::password_hash::PasswordHash;
use argon2::{Algorithm, Argon2, Params, PasswordVerifier, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use hkdf::Hkdf;
use rand::RngCore;
use ring::aead;
use sha2::Sha256;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

use crate::config::IdentityFile;
use crate::error::{AppError, AppResult};

/// Domain-separation salt for the conversation-key HKDF.
const E2E_HKDF_SALT: &[u8] = b"terminalchat-e2e-v1";

/// Argon2id instance shared with keytool (parameters must match).
fn argon2() -> Argon2<'static> {
    let params = Params::new(64 * 1024, 3, 1, Some(32)).expect("static argon2 params are valid");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

pub fn b64_encode(bytes: &[u8]) -> String {
    B64.encode(bytes)
}

pub fn b64_decode(s: &str) -> AppResult<Vec<u8>> {
    B64.decode(s)
        .map_err(|_| AppError::Crypto("invalid base64 value".into()))
}

/// Verify a password against an Argon2id PHC hash. Errors and mismatches
/// are indistinguishable to the caller (both mean "authentication failed").
pub fn verify_password(phc_hash: &str, password: &str) -> bool {
    match PasswordHash::new(phc_hash) {
        Ok(parsed) => Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok(),
        Err(_) => false,
    }
}

/// A new random 128-bit salt.
pub fn random_salt() -> [u8; 16] {
    let mut salt = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    salt
}

/// Derive a 256-bit key from a password and salt with Argon2id.
pub fn derive_key32(password: &str, salt: &[u8]) -> AppResult<Zeroizing<[u8; 32]>> {
    if salt.len() < 8 {
        return Err(AppError::Crypto("key derivation salt is too short".into()));
    }
    let mut key = Zeroizing::new([0u8; 32]);
    argon2()
        .hash_password_into(password.as_bytes(), salt, key.as_mut())
        .map_err(|_| AppError::Crypto("key derivation failed".into()))?;
    Ok(key)
}

/// AES-256-GCM seal with a fresh random 96-bit nonce.
/// Returns (nonce, ciphertext-with-tag).
pub fn aead_encrypt(key: &[u8; 32], plaintext: &[u8], aad: &[u8]) -> AppResult<(Vec<u8>, Vec<u8>)> {
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let mut nonce_bytes = [0u8; 12];
    rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, Payload { msg: plaintext, aad })
        .map_err(|_| AppError::Crypto("encryption failed".into()))?;
    Ok((nonce_bytes.to_vec(), ciphertext))
}

/// AES-256-GCM open. Fails closed on any tampering or wrong key/AAD.
pub fn aead_decrypt(key: &[u8; 32], nonce: &[u8], ciphertext: &[u8], aad: &[u8]) -> AppResult<Vec<u8>> {
    if nonce.len() != 12 {
        return Err(AppError::Crypto("invalid nonce length".into()));
    }
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    cipher
        .decrypt(Nonce::from_slice(nonce), Payload { msg: ciphertext, aad })
        .map_err(|_| AppError::Crypto("decryption failed (wrong key or tampered data)".into()))
}

/// Seal something under a key that is used for nothing else, so it needs no nonce.
pub fn aead_seal_once(key: &[u8; 32], plaintext: &[u8], aad: &[u8]) -> AppResult<Vec<u8>> {
    Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key))
        .encrypt(&Nonce::default(), Payload { msg: plaintext, aad })
        .map_err(|_| AppError::Crypto("encryption failed".into()))
}

pub fn aead_open_once(key: &[u8; 32], sealed: &[u8], aad: &[u8]) -> AppResult<Vec<u8>> {
    aead_decrypt(key, &[0; 12], sealed, aad)
}

/// A new random 256-bit key.
pub fn random_key() -> Zeroizing<[u8; 32]> {
    let mut key = Zeroizing::new([0u8; 32]);
    rand::rngs::OsRng.fill_bytes(key.as_mut());
    key
}

/// Seals the blocks of one file, also with AES-256-GCM. The key must never be used
/// for a second file, because the nonces are the numbers of the blocks.
pub struct FileCipher(aead::LessSafeKey);

impl FileCipher {
    pub fn new(key: &[u8; 32]) -> Self {
        let key = aead::UnboundKey::new(&aead::AES_256_GCM, key).expect("the key has the right length");
        FileCipher(aead::LessSafeKey::new(key))
    }

    fn nonce(index: u64) -> aead::Nonce {
        let mut nonce = [0u8; 12];
        nonce[4..].copy_from_slice(&index.to_be_bytes());
        aead::Nonce::assume_unique_for_key(nonce)
    }

    pub fn seal(&self, index: u64, block: &[u8]) -> AppResult<Vec<u8>> {
        let mut sealed = Vec::with_capacity(block.len() + aead::AES_256_GCM.tag_len());
        sealed.extend_from_slice(block);
        self.0
            .seal_in_place_append_tag(Self::nonce(index), aead::Aad::empty(), &mut sealed)
            .map_err(|_| AppError::Crypto("encryption failed".into()))?;
        Ok(sealed)
    }

    /// Fails for a block that was changed or belongs somewhere else.
    pub fn open(&self, index: u64, sealed: &[u8]) -> AppResult<Vec<u8>> {
        let mut block = sealed.to_vec();
        let length = self
            .0
            .open_in_place(Self::nonce(index), aead::Aad::empty(), &mut block)
            .map_err(|_| AppError::Crypto("a part of the file is damaged".into()))?
            .len();
        block.truncate(length);
        Ok(block)
    }
}

/// Decrypt the local user's X25519 private key with their password.
/// Any failure collapses to `AuthFailed` so callers cannot distinguish a
/// wrong password from tampered identity material.
pub fn decrypt_identity(identity: &IdentityFile, password: &str) -> AppResult<StaticSecret> {
    let salt = b64_decode(&identity.key_salt).map_err(|_| AppError::AuthFailed)?;
    let kek = derive_key32(password, &salt).map_err(|_| AppError::AuthFailed)?;
    let nonce = b64_decode(&identity.encrypted_private_key.nonce).map_err(|_| AppError::AuthFailed)?;
    let ciphertext =
        b64_decode(&identity.encrypted_private_key.ciphertext).map_err(|_| AppError::AuthFailed)?;

    let plaintext = aead_decrypt(&kek, &nonce, &ciphertext, identity.username.as_bytes())
        .map_err(|_| AppError::AuthFailed)?;
    let plaintext = Zeroizing::new(plaintext);
    let bytes: [u8; 32] = plaintext
        .as_slice()
        .try_into()
        .map_err(|_| AppError::AuthFailed)?;
    Ok(StaticSecret::from(bytes))
}

/// Parse a base64 X25519 public key.
pub fn parse_public_key(b64: &str) -> AppResult<PublicKey> {
    let bytes = b64_decode(b64)?;
    let arr: [u8; 32] = bytes
        .as_slice()
        .try_into()
        .map_err(|_| AppError::Crypto("public key must be 32 bytes".into()))?;
    Ok(PublicKey::from(arr))
}

/// Derive the symmetric conversation key shared by the two users:
/// HKDF-SHA256(ECDH(local_priv, peer_pub)) with the sorted username pair in
/// the info string, so both sides derive the same key and the key is bound
/// to this specific pair of identities.
pub fn conversation_key(
    local_secret: &StaticSecret,
    peer_public_b64: &str,
    user_a: &str,
    user_b: &str,
) -> AppResult<Zeroizing<[u8; 32]>> {
    let peer_public = parse_public_key(peer_public_b64)?;
    let shared = local_secret.diffie_hellman(&peer_public);
    // Reject the all-zero output produced by low-order points.
    if shared.as_bytes().iter().all(|&b| b == 0) {
        return Err(AppError::Crypto("invalid peer public key (low order point)".into()));
    }
    let (lo, hi) = if user_a <= user_b { (user_a, user_b) } else { (user_b, user_a) };
    let info = format!("conversation|{lo}|{hi}");

    let hkdf = Hkdf::<Sha256>::new(Some(E2E_HKDF_SALT), shared.as_bytes());
    let mut key = Zeroizing::new([0u8; 32]);
    hkdf.expand(info.as_bytes(), key.as_mut())
        .map_err(|_| AppError::Crypto("HKDF expansion failed".into()))?;
    Ok(key)
}

/// Associated data for transport encryption: binds a ciphertext to its
/// sender, recipient, message id and send time.
pub fn transport_aad(sender: &str, recipient: &str, id: &str, sent_at: i64) -> Vec<u8> {
    format!("{sender}|{recipient}|{id}|{sent_at}").into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;
    use x25519_dalek::PublicKey;

    #[test]
    fn aead_roundtrip_and_tamper() {
        let key = [7u8; 32];
        let (nonce, ct) = aead_encrypt(&key, b"hello world", b"aad").unwrap();
        assert_eq!(aead_decrypt(&key, &nonce, &ct, b"aad").unwrap(), b"hello world");
        // Wrong AAD fails.
        assert!(aead_decrypt(&key, &nonce, &ct, b"other").is_err());
        // Tampered ciphertext fails.
        let mut bad = ct.clone();
        bad[0] ^= 0xff;
        assert!(aead_decrypt(&key, &nonce, &bad, b"aad").is_err());
    }

    #[test]
    fn conversation_key_is_symmetric() {
        // Two independent identities derive the same conversation key.
        let a_secret = x25519_dalek::StaticSecret::random_from_rng(rand::rngs::OsRng);
        let b_secret = x25519_dalek::StaticSecret::random_from_rng(rand::rngs::OsRng);
        let a_pub = b64_encode(PublicKey::from(&a_secret).as_bytes());
        let b_pub = b64_encode(PublicKey::from(&b_secret).as_bytes());

        let key_ab = conversation_key(&a_secret, &b_pub, "alpha", "beta").unwrap();
        let key_ba = conversation_key(&b_secret, &a_pub, "beta", "alpha").unwrap();
        assert_eq!(key_ab.as_ref(), key_ba.as_ref());

        // A full message seals under one side and opens under the other.
        let aad = transport_aad("alpha", "beta", "id-1", 42);
        let (nonce, ct) = aead_encrypt(&key_ab, b"secret", &aad).unwrap();
        assert_eq!(aead_decrypt(&key_ba, &nonce, &ct, &aad).unwrap(), b"secret");
    }

    #[test]
    fn derive_key_is_deterministic() {
        let salt = [3u8; 16];
        let k1 = derive_key32("correct horse battery", &salt).unwrap();
        let k2 = derive_key32("correct horse battery", &salt).unwrap();
        assert_eq!(k1.as_ref(), k2.as_ref());
        let k3 = derive_key32("different password", &salt).unwrap();
        assert_ne!(k1.as_ref(), k3.as_ref());
    }

    #[test]
    fn file_blocks_are_plain_aes_gcm() {
        let sealed = FileCipher::new(&[7; 32]).seal(258, b"block").unwrap();
        assert_eq!(sealed, {
            let nonce = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2];
            Aes256Gcm::new(&[7; 32].into()).encrypt(Nonce::from_slice(&nonce), b"block".as_slice()).unwrap()
        });
        assert_eq!(FileCipher::new(&[7; 32]).open(258, &sealed).unwrap(), b"block");
        assert!(FileCipher::new(&[7; 32]).open(257, &sealed).is_err());
    }
}
