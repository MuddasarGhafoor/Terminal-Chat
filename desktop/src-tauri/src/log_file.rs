//! A small log file, to find out what went wrong.
//!
//! It holds technical events and errors only. No line of this app contains a
//! message or a password, and the lines of the libraries are left out.

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Manager};

use crate::db;
use crate::error::{AppError, AppResult};

/// A full file becomes the old one, so there are never more than two.
const MAX_BYTES: u64 = 1_000_000;

struct Log {
    path: PathBuf,
    file: File,
    size: u64,
    /// The newest line, and how often it came again since.
    last: String,
    repeated: u32,
}

static LOG: Mutex<Option<Log>> = Mutex::new(None);

impl Log {
    fn open(path: PathBuf) -> io::Result<Log> {
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        let size = file.metadata()?.len();
        Ok(Log { path, file, size, last: String::new(), repeated: 0 })
    }

    /// Write one line with the time. Without a connection the same line can come
    /// again and again; it is counted instead.
    fn add(&mut self, line: &str) -> io::Result<()> {
        if line == self.last {
            self.repeated += 1;
            return Ok(());
        }
        let time = db::local_time("%Y-%m-%d %H:%M:%S").unwrap_or_default();
        let mut text = String::new();
        if self.repeated > 0 {
            text += &format!("{time}  (the line above came {} more times)\n", self.repeated);
        }
        text += &format!("{time} {}\n", line.trim_end());
        if self.size + text.len() as u64 > MAX_BYTES {
            std::fs::rename(&self.path, self.path.with_extension("old.log"))?;
            *self = Log::open(self.path.clone())?;
        }
        self.file.write_all(text.as_bytes())?;
        self.size += text.len() as u64;
        self.last = line.to_string();
        self.repeated = 0;
        Ok(())
    }
}

/// Begin to write. What was logged before is not in the file.
pub fn open(app: &AppHandle) -> AppResult<()> {
    let dir = app
        .path()
        .app_log_dir()
        .map_err(|e| AppError::Internal(format!("cannot resolve the log directory: {e}")))?;
    std::fs::create_dir_all(&dir)?;
    *LOG.lock().expect("log lock") = Some(Log::open(dir.join("terminalchat.log"))?);
    Ok(())
}

pub fn path() -> Option<PathBuf> {
    LOG.lock().expect("log lock").as_ref().map(|log| log.path.clone())
}

/// Where the logger writes its lines to, one at a time.
pub struct Writer;

impl Write for Writer {
    fn write(&mut self, line: &[u8]) -> io::Result<usize> {
        if let Some(log) = LOG.lock().expect("log lock").as_mut() {
            log.add(&String::from_utf8_lossy(line))?;
        }
        Ok(line.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Note where the app crashed, but not the message, which can quote a text.
pub fn watch_crashes() {
    let show = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        match info.location() {
            Some(at) => tracing::error!("crash at {}:{}", at.file(), at.line()),
            None => tracing::error!("crash"),
        }
        show(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_the_same_line_and_starts_a_new_file_when_full() {
        let dir = std::env::temp_dir().join(format!("tc-log-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("terminalchat.log");
        let mut log = Log::open(path.clone()).unwrap();
        for line in ["one\n", "two\n", "two\n", "two\n", "three\n"] {
            log.add(line).unwrap();
        }
        let text = std::fs::read_to_string(&path).unwrap();
        let ends: Vec<&str> = text.lines().map(|l| &l[20..]).collect();
        assert_eq!(ends, ["one", "two", " (the line above came 2 more times)", "three"]);

        log.size = MAX_BYTES;
        log.add("four\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap().lines().count(), 1);
        assert_eq!(std::fs::read_to_string(dir.join("terminalchat.old.log")).unwrap(), text);
        drop(log);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
