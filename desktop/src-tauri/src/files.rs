//! Files, pictures and videos that belong to messages.
//!
//! A file never goes through the relay. Adding one seals it here, under a random
//! key of its own, and sends a message with its name, size and key. The app of the
//! other person then fetches the sealed file directly from this one (see
//! `src/lib/transfers.ts`), as soon as both are online.
//!
//! Both devices keep the file as it travelled: numbered blocks of [`SEALED`] bytes,
//! which open only with the key inside the message. Deleting the message therefore
//! makes the file unreadable, and a new password does not have to touch it.
//!
//! In the folder of the user, named after the message:
//!   * `<id>`       the complete file
//!   * `<id>.part`  what has arrived so far; every block in it was checked
//!   * `<id>.new`   being added right now

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Manager};
use tracing::warn;
use zeroize::Zeroizing;

use crate::crypto::{self, FileCipher};
use crate::db::{self, FileRow};
use crate::error::{AppError, AppResult};
use crate::state::{AppState, Session};

/// A block of a file, and the same one sealed.
const PLAIN: usize = SEALED - TAG;
const SEALED: usize = 64 * 1024;
const TAG: usize = 16;

/// Bigger files are not accepted.
pub const MAX_SIZE: u64 = 2 * 1024 * 1024 * 1024;
/// Bigger files wait until the other person asks for them.
pub const ASK_ABOVE: u64 = 20 * 1024 * 1024;

/// A bigger picture is not shown, only offered to save or open.
const MAX_PICTURE: u64 = 64 * 1024 * 1024;

/// At most this much is read at once, for the other device or for the screen.
const MAX_READ: u64 = 4 * 1024 * 1024;
const MAX_NAME_CHARS: usize = 150;

/// Programs and scripts. They can be saved, but not opened from the chat.
const RISKY: &[&str] = &[
    "appinstaller", "application", "appref-ms", "appx", "appxbundle", "bat", "chm", "cmd", "com", "cpl",
    "diagcab", "dll", "exe", "gadget", "hta", "inf", "iso", "img", "jar", "js", "jse", "library-ms", "lnk",
    "mht", "mhtml", "msc", "msi", "msix", "msixbundle", "msp", "mst", "pif", "ps1", "psm1", "py", "pyw",
    "reg", "scf", "scr", "search-ms", "sh", "settingcontent-ms", "url", "vb", "vbe", "vbs", "vhd", "vhdx",
    "website", "ws", "wsf", "wsh", "xll",
];

/// How big a file is once it is sealed.
pub fn sealed_size(size: u64) -> u64 {
    size + size.div_ceil(PLAIN as u64) * TAG as u64
}

/// The folder with the files of a user.
pub fn dir(app: &AppHandle, username: &str) -> AppResult<PathBuf> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("files").join(username))
        .map_err(|e| AppError::Internal(format!("cannot resolve data directory: {e}")))
}

/// Ids come from the other person too, so only a real one becomes a file name.
fn path(dir: &Path, id: &str, ending: &str) -> AppResult<PathBuf> {
    let plain = id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-');
    if !plain {
        return Err(AppError::InvalidInput("This file cannot be used.".into()));
    }
    Ok(dir.join(format!("{id}{ending}")))
}

/// Words for the person when the disk is the problem.
fn disk_error(e: std::io::Error) -> AppError {
    match e.kind() {
        ErrorKind::StorageFull => AppError::InvalidInput("There is not enough space on the disk.".into()),
        _ => AppError::InvalidInput(format!("The file could not be saved: {e}.")),
    }
}

fn not_here() -> AppError {
    AppError::InvalidInput("This file is not on this computer.".into())
}

fn cipher_of(row: &FileRow) -> AppResult<FileCipher> {
    let key: Zeroizing<Vec<u8>> = crypto::b64_decode(&row.header.key)?.into();
    let key: &[u8; 32] = key.as_slice().try_into().map_err(|_| AppError::Crypto("wrong key length".into()))?;
    Ok(FileCipher::new(key))
}

/// What the database knows about a file. An error when there is no such message.
pub fn row(session: &Session, id: &str) -> AppResult<FileRow> {
    let store = session.db.lock().expect("db lock");
    let row = db::get_file(&store.conn, &store.key, &session.username, id)?;
    row.filter(|row| row.header.size <= MAX_SIZE).ok_or_else(not_here)
}

// ---- Adding a file of this computer ------------------------------------------

/// A file that is being sealed. The window hands over its contents bit by bit.
pub struct Adding {
    file: File,
    cipher: FileCipher,
    key: Zeroizing<[u8; 32]>,
    size: u64,
    done: u64,
}

pub type AllAdding = Mutex<HashMap<String, Arc<Mutex<Adding>>>>;

fn no_longer_added() -> AppError {
    AppError::InvalidInput("The file is no longer being added.".into())
}

pub fn start_adding(dir: &Path, adding: &AllAdding, size: u64) -> AppResult<String> {
    if size > MAX_SIZE {
        return Err(AppError::InvalidInput("Files can be up to 2 GB.".into()));
    }
    fs::create_dir_all(dir)?;
    let id = uuid::Uuid::new_v4().to_string();
    let key = crypto::random_key();
    let file = File::create(path(dir, &id, ".new")?).map_err(disk_error)?;
    let new = Adding { file, cipher: FileCipher::new(&key), key, size, done: 0 };
    adding.lock().expect("files lock").insert(id.clone(), Arc::new(Mutex::new(new)));
    Ok(id)
}

/// Seal the next part. Every part but the last must consist of whole blocks.
pub fn add_part(adding: &AllAdding, id: &str, part: &[u8]) -> AppResult<()> {
    let current = adding.lock().expect("files lock").get(id).cloned().ok_or_else(no_longer_added)?;
    let mut new = current.lock().expect("files lock");
    let after = new.done + part.len() as u64;
    if after > new.size || new.done % PLAIN as u64 != 0 {
        return Err(AppError::InvalidInput("The file was changed while it was read.".into()));
    }
    let mut sealed = Vec::with_capacity(sealed_size(part.len() as u64) as usize);
    for (i, block) in part.chunks(PLAIN).enumerate() {
        sealed.extend(new.cipher.seal(new.done / PLAIN as u64 + i as u64, block)?);
    }
    new.file.write_all(&sealed).map_err(disk_error)?;
    new.done = after;
    Ok(())
}

/// The whole file is sealed. Returns the key, in base64.
pub fn finish_adding(dir: &Path, adding: &AllAdding, id: &str) -> AppResult<(String, u64)> {
    let current = adding.lock().expect("files lock").remove(id).ok_or_else(no_longer_added)?;
    let new = current.lock().expect("files lock");
    let (unfinished, complete) = (path(dir, id, ".new")?, path(dir, id, "")?);
    let result = if new.done == new.size {
        new.file.sync_all().and_then(|_| fs::rename(&unfinished, complete)).map_err(disk_error)
    } else {
        Err(AppError::InvalidInput("The file was changed while it was read.".into()))
    };
    if let Err(e) = result {
        let _ = fs::remove_file(unfinished);
        return Err(e);
    }
    Ok((crypto::b64_encode(new.key.as_ref()), new.size))
}

pub fn cancel_adding(dir: &Path, adding: &AllAdding, id: &str) {
    if adding.lock().expect("files lock").remove(id).is_some() {
        remove(dir, id);
    }
}

// ---- Exchanging a file with the other device ---------------------------------

/// Read a piece of a complete file as it is stored, to send it.
pub fn read_sealed(dir: &Path, id: &str, from: u64, length: u64) -> AppResult<Vec<u8>> {
    let mut file = File::open(path(dir, id, "")?).map_err(|_| not_here())?;
    file.seek(SeekFrom::Start(from))?;
    let mut piece = Vec::new();
    file.take(length.min(MAX_READ)).read_to_end(&mut piece)?;
    Ok(piece)
}

/// How much of a file has arrived. After the app was closed in the middle, the end
/// may be broken, so everything is checked and only good blocks count.
pub fn arrived(dir: &Path, id: &str, row: &FileRow) -> AppResult<u64> {
    let part = path(dir, id, ".part")?;
    let mut file = match OpenOptions::new().read(true).write(true).open(&part) {
        Ok(file) => file,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(disk_error(e)),
    };
    let cipher = cipher_of(row)?;
    let total = sealed_size(row.header.size);
    let (mut good, mut index) = (0, 0);
    let mut block = vec![0u8; SEALED];
    while good < total {
        let length = (total - good).min(SEALED as u64) as usize;
        if file.read_exact(&mut block[..length]).is_err() || cipher.open(index, &block[..length]).is_err() {
            break;
        }
        good += length as u64;
        index += 1;
    }
    file.set_len(good).map_err(disk_error)?;
    Ok(good)
}

/// Add blocks from the other device, after checking every one of them.
pub fn write_arrived(dir: &Path, id: &str, row: &FileRow, from: u64, sealed: &[u8]) -> AppResult<()> {
    let total = sealed_size(row.header.size);
    let after = from + sealed.len() as u64;
    let whole = after == total || (after < total && sealed.len() % SEALED == 0);
    if from % SEALED as u64 != 0 || !whole {
        return Err(AppError::InvalidInput("The other device sent something unexpected.".into()));
    }
    let cipher = cipher_of(row)?;
    for (i, block) in sealed.chunks(SEALED).enumerate() {
        cipher.open(from / SEALED as u64 + i as u64, block)?;
    }
    fs::create_dir_all(dir)?;
    let mut file = OpenOptions::new().create(true).append(true).open(path(dir, id, ".part")?).map_err(disk_error)?;
    if file.metadata()?.len() != from {
        return Err(AppError::InvalidInput("The other device sent something unexpected.".into()));
    }
    file.write_all(sealed).map_err(disk_error)
}

/// Everything has arrived: the file gets its final name.
pub fn finish_arrived(dir: &Path, id: &str, row: &FileRow) -> AppResult<()> {
    fs::create_dir_all(dir)?;
    let part = path(dir, id, ".part")?;
    // An empty file has no blocks.
    let file = OpenOptions::new().create(true).append(true).open(&part).map_err(disk_error)?;
    if file.metadata()?.len() != sealed_size(row.header.size) {
        return Err(AppError::InvalidInput("The file is not complete.".into()));
    }
    file.sync_all().map_err(disk_error)?;
    drop(file);
    fs::rename(part, path(dir, id, "")?).map_err(disk_error)
}

// ---- Using a file ------------------------------------------------------------

/// Read a piece of the original contents.
fn read_plain(dir: &Path, id: &str, row: &FileRow, from: u64, length: u64) -> AppResult<Vec<u8>> {
    let end = (from + length).min(row.header.size);
    if from >= end {
        return Ok(Vec::new());
    }
    let mut file = File::open(path(dir, id, "")?).map_err(|_| not_here())?;
    let cipher = cipher_of(row)?;
    let first = from / PLAIN as u64;
    file.seek(SeekFrom::Start(first * SEALED as u64))?;
    let total = sealed_size(row.header.size);
    let mut plain = Vec::with_capacity((end - from) as usize + PLAIN);
    let mut block = vec![0u8; SEALED];
    for index in first..=(end - 1) / PLAIN as u64 {
        let length = (total - index * SEALED as u64).min(SEALED as u64) as usize;
        file.read_exact(&mut block[..length])?;
        plain.extend(cipher.open(index, &block[..length])?);
    }
    let start = (from - first * PLAIN as u64) as usize;
    plain.truncate(start + (end - from) as usize);
    plain.drain(..start);
    Ok(plain)
}

/// Write the original file somewhere. Windows is told that a file of the other
/// person comes from outside, as a browser does, so programs treat it with care.
pub fn export(dir: &Path, id: &str, row: &FileRow, target: &Path) -> AppResult<()> {
    let write = || -> AppResult<()> {
        let mut file = File::create(target).map_err(disk_error)?;
        let mut done = 0;
        while done < row.header.size {
            let piece = read_plain(dir, id, row, done, MAX_READ)?;
            file.write_all(&piece).map_err(disk_error)?;
            done += piece.len() as u64;
        }
        Ok(())
    };
    let result = write();
    if result.is_err() {
        let _ = fs::remove_file(target);
    } else if cfg!(windows) && !row.outgoing {
        let mut stream = target.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        // Not every disk can keep this note.
        let _ = fs::write(stream, "[ZoneTransfer]\r\nZoneId=3\r\n");
    }
    result
}

/// A name that is safe to use on this computer, whatever the other person sent.
pub fn safe_name(name: &str) -> String {
    let invisible = |c: char| matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}');
    let mut clean: String = name
        .chars()
        .filter(|c| !invisible(*c))
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .collect();
    let count = clean.chars().count();
    if count > MAX_NAME_CHARS {
        // Keep the ending, which says what kind of file it is.
        let ending = clean.rfind('.').map(|at| clean[at..].to_string()).filter(|e| e.chars().count() <= 20);
        let ending = ending.unwrap_or_default();
        let kept = MAX_NAME_CHARS - ending.chars().count();
        clean = clean.chars().take(kept).chain(ending.chars()).collect();
    }
    let clean = clean.trim().trim_end_matches(['.', ' ']);
    let stem = clean.split('.').next().unwrap_or_default().trim().to_ascii_uppercase();
    let numbered = |word: &str| stem.strip_prefix(word).is_some_and(|n| n.len() == 1 && n != "0");
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str()) || numbered("COM") || numbered("LPT");
    match clean {
        "" => "file".into(),
        _ if reserved => format!("_{clean}"),
        _ => clean.into(),
    }
}

/// Whether a file may be opened from the chat.
pub fn can_open(name: &str) -> bool {
    let name = safe_name(name);
    name.rsplit_once('.').is_some_and(|(_, ending)| !RISKY.contains(&ending.to_ascii_lowercase().as_str()))
}

/// The folder for the readable copies that other programs open.
pub fn open_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_cache_dir()
        .map(|dir| dir.join("open"))
        .map_err(|e| AppError::Internal(format!("cannot resolve cache directory: {e}")))
}

/// Make a readable copy for the program that opens it. It cannot be changed, so
/// nobody edits a copy that disappears when the app closes.
pub fn copy_to_open(open_dir: &Path, dir: &Path, id: &str, row: &FileRow) -> AppResult<PathBuf> {
    let folder = path(open_dir, id, "")?;
    fs::create_dir_all(&folder)?;
    let copy = folder.join(safe_name(&row.name));
    if fs::metadata(&copy).is_ok_and(|file| file.len() == row.header.size && file.permissions().readonly()) {
        return Ok(copy);
    }
    export(dir, id, row, &copy)?;
    let mut permissions = fs::metadata(&copy)?.permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&copy, permissions)?;
    Ok(copy)
}

/// Remove the readable copies. One that is still open in a program stays until the
/// next time.
#[allow(clippy::permissions_set_readonly_false)]
pub fn remove_copies(open_dir: &Path) {
    for folder in fs::read_dir(open_dir).into_iter().flatten().flatten() {
        for copy in fs::read_dir(folder.path()).into_iter().flatten().flatten() {
            if let Ok(mut permissions) = copy.metadata().map(|m| m.permissions()) {
                permissions.set_readonly(false);
                let _ = fs::set_permissions(copy.path(), permissions);
            }
        }
        let _ = fs::remove_dir_all(folder.path());
    }
}

// ---- Tidying up ----------------------------------------------------------------

/// Remove whatever there is of a file.
pub fn remove(dir: &Path, id: &str) {
    for ending in ["", ".part", ".new"] {
        if let Ok(file) = path(dir, id, ending) {
            if let Err(e) = fs::remove_file(file) {
                if e.kind() != ErrorKind::NotFound {
                    warn!("cannot remove a file: {e}");
                }
            }
        }
    }
}

pub fn remove_all(dir: &Path) -> AppResult<()> {
    match fs::remove_dir_all(dir) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

/// Make the folder and the database agree, once after the login: remove files
/// without a message, and note which ones are missing.
pub fn tidy(dir: &Path, store: &db::Store) -> AppResult<()> {
    let known: HashMap<String, bool> = db::all_files(&store.conn)?.into_iter().collect();
    for (id, here) in &known {
        if *here && !path(dir, id, "").is_ok_and(|file| file.exists()) {
            db::set_file_here(&store.conn, id, false)?;
        }
    }
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let (id, ending) = name.split_once('.').unwrap_or((&name, ""));
        if ending == "new" || !known.contains_key(id) {
            if let Err(e) = fs::remove_file(entry.path()) {
                warn!("cannot remove a file without a message: {e}");
            }
        }
    }
    Ok(())
}

// ---- Showing pictures and videos -------------------------------------------------

/// The address `tcfile://localhost/<id>` that the window shows files from.
pub const SCHEME: &str = "tcfile";

/// Read "bytes=0-99" or "bytes=100-".
fn range(text: &str, size: u64) -> Option<(u64, u64)> {
    let (from, to) = text.strip_prefix("bytes=")?.split_once('-')?;
    let from: u64 = from.parse().ok()?;
    let to = if to.is_empty() { size - 1 } else { to.parse::<u64>().ok()?.min(size - 1) };
    (from <= to).then_some((from, to))
}

/// Answer one request of the window with the readable contents, from memory only.
pub fn serve(app: &AppHandle, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let answer = || -> AppResult<Response<Vec<u8>>> {
        let session = app.state::<AppState>().current_session()?;
        let id = request.uri().path().trim_start_matches('/');
        let row = row(&session, id)?;
        let size = row.header.size;
        if !row.here || size == 0 {
            return Err(not_here());
        }
        let response = Response::builder()
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_TYPE, "application/octet-stream");
        let wanted = request.headers().get(header::RANGE).and_then(|value| value.to_str().ok());
        let response = match wanted {
            // Players ask for pieces and get as much as fits in one.
            Some(text) => match range(text, size) {
                Some((from, to)) => {
                    let body = read_plain(&session.files, id, &row, from, (to - from + 1).min(MAX_READ))?;
                    let last = from + body.len() as u64 - 1;
                    response
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(header::CONTENT_RANGE, format!("bytes {from}-{last}/{size}"))
                        .body(body)
                }
                None => response
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                    .body(Vec::new()),
            },
            // Pictures come in one piece.
            None if size > MAX_PICTURE => return Err(AppError::InvalidInput("too big to show".into())),
            None => response.body(read_plain(&session.files, id, &row, 0, size)?),
        };
        response.map_err(|e| AppError::Internal(e.to_string()))
    };
    answer().unwrap_or_else(|e| {
        warn!("cannot show a file: {e}");
        let mut response = Response::new(Vec::new());
        *response.status_mut() = StatusCode::NOT_FOUND;
        response
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::control::FileHeader;

    const ID: &str = "0d9bf2f0-5a42-4a0e-9d70-0123456789ab";

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tc-files-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn contents(size: usize) -> Vec<u8> {
        (0..size).map(|i| (i * 31 % 251) as u8).collect()
    }

    /// Seal a file in the way the window does.
    fn add(dir: &Path, data: &[u8]) -> (String, FileRow) {
        let adding = AllAdding::default();
        let id = start_adding(dir, &adding, data.len() as u64).unwrap();
        for part in data.chunks(3 * PLAIN) {
            add_part(&adding, &id, part).unwrap();
        }
        let (key, size) = finish_adding(dir, &adding, &id).unwrap();
        let header = FileHeader { key, size, width: None, height: None, voice: None };
        (id, FileRow { outgoing: false, here: true, state: 0, header, name: "a.bin".into() })
    }

    #[test]
    fn a_file_arrives_as_it_was_also_after_an_interruption() {
        for size in [0, 1, PLAIN - 1, PLAIN, PLAIN + 1, 5 * PLAIN + 77] {
            let (from, to) = (folder(&format!("from-{size}")), folder(&format!("to-{size}")));
            let data = contents(size);
            let (id, row) = add(&from, &data);
            let total = sealed_size(size as u64);
            assert_eq!(fs::metadata(path(&from, &id, "").unwrap()).unwrap().len(), total);
            if size > 0 {
                let stored = fs::read(path(&from, &id, "").unwrap()).unwrap();
                assert!(!stored.windows(16.min(size)).any(|w| w == &data[..16.min(size)]) || size < 16);
            }
            let mut at = arrived(&to, &id, &row).unwrap();
            assert_eq!(at, 0);
            while at < total {
                let piece = read_sealed(&from, &id, at, 2 * SEALED as u64).unwrap();
                write_arrived(&to, &id, &row, at, &piece).unwrap();
                // The app was closed while it wrote.
                let part = path(&to, &id, ".part").unwrap();
                OpenOptions::new().append(true).open(&part).unwrap().write_all(b"broken end").unwrap();
                at = arrived(&to, &id, &row).unwrap();
                assert_eq!(at, fs::metadata(&part).unwrap().len());
            }
            finish_arrived(&to, &id, &row).unwrap();
            let target = to.join("saved.bin");
            export(&to, &id, &row, &target).unwrap();
            assert_eq!(fs::read(&target).unwrap(), data);
            for (start, length) in [(0, 10), (PLAIN - 5, 20), (size.saturating_sub(3), 100)] {
                let end = (start + length).min(size);
                let wanted = data.get(start..end).unwrap_or_default();
                assert_eq!(read_plain(&to, &id, &row, start as u64, length as u64).unwrap(), wanted);
            }
            let _ = fs::remove_dir_all(from);
            let _ = fs::remove_dir_all(to);
        }
    }

    #[test]
    fn copies_to_open_are_marked_and_removed() {
        let (dir, open) = (folder("copy"), folder("copy-open"));
        let (id, row) = add(&dir, b"hello");
        let copy = copy_to_open(&open, &dir, &id, &row).unwrap();
        assert_eq!(copy_to_open(&open, &dir, &id, &row).unwrap(), copy);
        assert_eq!((fs::read(&copy).unwrap().as_slice(), copy.ends_with("a.bin")), (b"hello".as_slice(), true));
        assert!(fs::metadata(&copy).unwrap().permissions().readonly());
        #[cfg(windows)]
        {
            let note = format!("{}:Zone.Identifier", copy.display());
            assert!(fs::read_to_string(note).unwrap().contains("ZoneId=3"));
        }
        remove_copies(&open);
        assert_eq!(fs::read_dir(&open).unwrap().count(), 0);
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(open);
    }

    #[test]
    fn changed_or_misplaced_blocks_are_refused() {
        let (from, to) = (folder("bad-from"), folder("bad-to"));
        let (id, row) = add(&from, &contents(3 * PLAIN));
        let block = SEALED as u64;
        let mut first = read_sealed(&from, &id, 0, block).unwrap();
        let second = read_sealed(&from, &id, block, block).unwrap();
        assert!(write_arrived(&to, &id, &row, 0, &second).is_err());
        assert!(write_arrived(&to, &id, &row, 0, &first[..100]).is_err());
        assert!(write_arrived(&to, &id, &row, block, &second).is_err());
        first[7] ^= 1;
        assert!(write_arrived(&to, &id, &row, 0, &first).is_err());
        assert_eq!(arrived(&to, &id, &row).unwrap(), 0);
        assert!(finish_arrived(&to, &id, &row).is_err());
        let _ = fs::remove_dir_all(from);
        let _ = fs::remove_dir_all(to);
    }

    #[test]
    fn a_file_that_changes_while_it_is_added_is_not_sent() {
        let dir = folder("changed");
        let adding = AllAdding::default();
        let id = start_adding(&dir, &adding, 100).unwrap();
        add_part(&adding, &id, &[1; 60]).unwrap();
        assert!(add_part(&adding, &id, &[1; 60]).is_err());
        assert!(finish_adding(&dir, &adding, &id).is_err());
        let id = start_adding(&dir, &adding, 100).unwrap();
        cancel_adding(&dir, &adding, &id);
        assert!(add_part(&adding, &id, &[1; 100]).is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        assert!(start_adding(&dir, &adding, MAX_SIZE + 1).is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn names_and_ids_cannot_leave_the_folder() {
        assert!(path(Path::new("x"), ID, "").is_ok());
        for id in ["", "..", "../../../../windows/system32/abcdefghi", "C:\\a", &ID.replace('-', "/")] {
            assert!(path(Path::new("x"), id, "").is_err(), "{id}");
        }
        for (name, safe) in [
            ("report.pdf", "report.pdf"),
            ("..\\..\\evil.txt", ".._.._evil.txt"),
            ("a/b:c.txt", "a_b_c.txt"),
            ("con.txt", "_con.txt"),
            ("COM1", "_COM1"),
            ("column.txt", "column.txt"),
            ("name. . ", "name"),
            ("photo\u{202e}gpj.exe", "photogpj.exe"),
            ("  ", "file"),
        ] {
            assert_eq!(safe_name(name), safe);
        }
        let long = safe_name(&format!("{}.docx", "ä".repeat(400)));
        assert!(long.chars().count() == MAX_NAME_CHARS && long.ends_with(".docx"));
        assert!(can_open("a.pdf") && can_open("a.b.docx"));
        assert!(!can_open("a.EXE") && !can_open("a.pdf.lnk ") && !can_open("program"));
    }

    #[test]
    fn ranges() {
        assert_eq!(range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(range("bytes=90-500", 100), Some((90, 99)));
        for bad in ["bytes=100-", "bytes=9-3", "bytes=-5", "items=0-1", "bytes=a-b"] {
            assert_eq!(range(bad, 100), None);
        }
    }

    #[test]
    fn files_without_a_message_are_removed() {
        let dir = folder("tidy");
        let conn = db::open(&dir.join("t.db"), "alpha", "beta", "a", "b").unwrap();
        let store = db::Store { conn, key: Zeroizing::new([1; 32]) };
        let files = dir.join("files");
        let (kept, row) = add(&files, &contents(10));
        let (orphan, _) = add(&files, &contents(10));
        let missing = ID.to_string();
        for id in [&kept, &missing] {
            let content = crate::control::encode_file(None, &row.header, "a.bin").unwrap();
            let message = db::NewMessage {
                id,
                sender: "alpha",
                recipient: "beta",
                content: &content,
                created_at: 1,
                status: 0,
                read_acked: true,
                needs_send: true,
            };
            db::insert_message(&store.conn, &store.key, &message).unwrap();
            db::set_file_here(&store.conn, id, true).unwrap();
        }
        fs::write(path(&files, &kept, ".new").unwrap(), "x").unwrap();
        tidy(&files, &store).unwrap();
        assert!(path(&files, &kept, "").unwrap().exists() && !path(&files, &kept, ".new").unwrap().exists());
        assert!(!path(&files, &orphan, "").unwrap().exists());
        let mut here = db::all_files(&store.conn).unwrap();
        here.sort_by_key(|(_, here)| *here);
        assert_eq!(here, [(missing, false), (kept, true)]);
        drop(store);
        let _ = fs::remove_dir_all(dir);
    }
}
