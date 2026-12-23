//! Application error type. Serializes to a plain string so the frontend can
//! display it directly; sensitive details are never included in messages
//! that cross the IPC boundary.

use serde::Serialize;

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// Deliberately generic: never reveals whether username or password
    /// (or which part of the identity material) was wrong.
    #[error("Authentication failed.")]
    AuthFailed,

    #[error("Configuration error: {0}")]
    Config(String),

    #[error("Cryptography error: {0}")]
    Crypto(String),

    #[error("Storage error: {0}")]
    Database(String),

    /// The database file itself is broken (as opposed to locked, full, ...).
    #[error("Storage error: {0}")]
    Damaged(String),

    /// Shown to the person as written.
    #[error("{0}")]
    InvalidInput(String),

    #[error("No active session.")]
    NoSession,

    #[error("Internal error: {0}")]
    Internal(String),
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}
