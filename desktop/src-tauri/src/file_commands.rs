//! IPC commands for files (see files.rs). The window reads the files a person
//! picks and moves the sealed ones between the two devices; everything that
//! touches the disk or a key happens here.

use std::path::PathBuf;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use terminalchat_proto::{ClientFrame, SIGNAL_PREFIX};

use crate::commands::{remember_saved, run_blocking, send_control, stored_message, store_and_send_with};
use crate::control::{self, FileHeader};
use crate::crypto;
use crate::db::{self, MessageDto};
use crate::error::{AppError, AppResult};
use crate::files;
use crate::setup;
use crate::state::{AppState, Session};
use crate::ws_client;

/// Longest text one app can tell the other while they connect.
const MAX_SIGNAL: usize = 32 * 1024;
/// A picture is never bigger than this in one direction.
const MAX_PIXELS: u32 = 100_000;
const MAX_VOICE_SECONDS: u32 = 24 * 60 * 60;

fn unreadable() -> AppError {
    AppError::InvalidInput("The file could not be read.".into())
}

/// A value that comes with a part of a file.
fn value<'a>(request: &'a Request<'_>, name: &str) -> AppResult<&'a str> {
    request.headers().get(name).and_then(|value| value.to_str().ok()).ok_or_else(unreadable)
}

/// The part itself.
fn part<'a>(request: &'a Request<'_>) -> AppResult<&'a [u8]> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        _ => Err(unreadable()),
    }
}

// ---- Sending ------------------------------------------------------------------

/// Begin to add a file. Returns the id of the message it will belong to.
#[tauri::command(async)]
pub fn add_file(state: State<'_, AppState>, size: u64) -> AppResult<String> {
    files::start_adding(&state.current_session()?.files, &state.adding, size)
}

#[tauri::command(async)]
pub fn add_file_part(state: State<'_, AppState>, request: Request<'_>) -> AppResult<()> {
    files::add_part(&state.adding, value(&request, "id")?, part(&request)?)
}

#[tauri::command(async)]
pub fn cancel_file(state: State<'_, AppState>, id: String) -> AppResult<()> {
    files::cancel_adding(&state.current_session()?.files, &state.adding, &id);
    Ok(())
}

/// Send the message that announces the file.
#[tauri::command(async)]
pub fn send_file(
    state: State<'_, AppState>,
    id: String,
    name: String,
    width: Option<u32>,
    height: Option<u32>,
    voice: Option<u32>,
    reply_to: Option<String>,
) -> AppResult<MessageDto> {
    let session = state.current_session()?;
    let (key, size) = files::finish_adding(&session.files, &state.adding, &id)?;
    let fits = |pixels: &u32| (1..=MAX_PIXELS).contains(pixels);
    let header = FileHeader {
        key,
        size,
        width: width.filter(fits),
        height: height.filter(fits),
        voice: voice.filter(|seconds| *seconds <= MAX_VOICE_SECONDS),
    };
    let reply_to = reply_to.filter(|id| id.len() <= 64 && !id.chars().any(char::is_control));
    let content = control::encode_file(reply_to.as_deref(), &header, &files::safe_name(&name))?;
    let sent = store_and_send_with(&state, &session, id.clone(), &content, |store| {
        db::set_file_here(&store.conn, &id, true)
    });
    if let Err(e) = sent {
        files::remove(&session.files, &id);
        return Err(e);
    }
    stored_message(&session, &id)
}

// ---- Exchanging files with the other device ------------------------------------

/// Tell the other app something it needs to connect directly. It gets there at once
/// or not at all, and the relay cannot read it.
#[tauri::command]
pub fn send_signal(state: State<'_, AppState>, text: String) -> AppResult<()> {
    let session = state.current_session()?;
    if text.len() > MAX_SIGNAL {
        return Err(AppError::InvalidInput("The connection details are too long.".into()));
    }
    if let Some(ws) = state.ws_handle().filter(|ws| ws.is_connected()) {
        let aad = ws_client::signal_aad(&session.username, &session.peer_username);
        let (nonce, sealed) = crypto::aead_encrypt(&session.conv_key, text.as_bytes(), &aad)?;
        let id = format!("{SIGNAL_PREFIX}{}", crypto::b64_encode(&[nonce, sealed].concat()));
        ws.send(ClientFrame::ReadAck { to: session.peer_username.clone(), ids: vec![id] });
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WantedFile {
    id: String,
    /// Bytes to move, which is a little more than the file has.
    total: u64,
}

/// The files that should come here now.
#[tauri::command(async)]
pub fn wanted_files(state: State<'_, AppState>) -> AppResult<Vec<WantedFile>> {
    let session = state.current_session()?;
    let store = session.db.lock().expect("db lock");
    let wanted = db::wanted_files(&store.conn, &session.username)?;
    Ok(wanted
        .into_iter()
        .map(|(id, size)| (id, size as u64))
        .filter(|(_, size)| *size <= files::MAX_SIZE)
        .map(|(id, size)| WantedFile { id, total: files::sealed_size(size) })
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferedFile {
    /// It was not deleted.
    known: bool,
    /// It is on this device, so the other one can have it.
    here: bool,
    /// The person has paused it.
    paused: bool,
    total: u64,
}

/// Whether one of your own files can be handed over.
#[tauri::command(async)]
pub fn offered_file(state: State<'_, AppState>, id: String) -> AppResult<OfferedFile> {
    let session = state.current_session()?;
    Ok(match files::row(&session, &id) {
        Ok(row) if row.outgoing => OfferedFile {
            known: true,
            here: row.here,
            paused: row.state == db::FILE_HOLD,
            total: files::sealed_size(row.header.size),
        },
        _ => OfferedFile { known: false, here: false, paused: false, total: 0 },
    })
}

/// A piece of your own file, as it goes to the other device.
#[tauri::command(async)]
pub fn read_file(state: State<'_, AppState>, id: String, from: u64, length: u64) -> AppResult<Response> {
    let session = state.current_session()?;
    if !files::row(&session, &id)?.outgoing {
        return Err(AppError::InvalidInput("This file cannot be sent.".into()));
    }
    files::read_sealed(&session.files, &id, from, length).map(Response::new)
}

fn incoming(session: &Session, id: &str) -> AppResult<db::FileRow> {
    let row = files::row(session, id)?;
    if row.outgoing || row.here {
        return Err(AppError::InvalidInput("This file is already here.".into()));
    }
    Ok(row)
}

/// How much of a file of the other person is here.
#[tauri::command(async)]
pub fn arrived_bytes(state: State<'_, AppState>, id: String) -> AppResult<u64> {
    let session = state.current_session()?;
    files::arrived(&session.files, &id, &incoming(&session, &id)?)
}

/// Keep the next piece. The headers name the file and the place of the piece.
#[tauri::command(async)]
pub fn write_file(state: State<'_, AppState>, request: Request<'_>) -> AppResult<()> {
    let id = value(&request, "id")?;
    let from = value(&request, "from")?.parse().map_err(|_| unreadable())?;
    let session = state.current_session()?;
    files::write_arrived(&session.files, id, &incoming(&session, id)?, from, part(&request)?)
}

/// The file is complete: show it, and let the other person know.
#[tauri::command(async)]
pub fn finish_file(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<()> {
    let session = state.current_session()?;
    files::finish_arrived(&session.files, &id, &incoming(&session, &id)?)?;
    {
        let store = session.db.lock().expect("db lock");
        db::set_file_here(&store.conn, &id, true)?;
    }
    send_control(&state, &session, &control::encode_file_state(&id, true))?;
    ws_client::show_change(&app, stored_message(&session, &id)?);
    Ok(())
}

/// What happens with a file next.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FileStep {
    Go,
    Hold,
    /// The other person has it no longer.
    Gone,
}

#[tauri::command(async)]
pub fn set_file_step(app: AppHandle, state: State<'_, AppState>, id: String, step: FileStep) -> AppResult<()> {
    let session = state.current_session()?;
    {
        let store = session.db.lock().expect("db lock");
        let next = match step {
            FileStep::Go => db::FILE_GO,
            FileStep::Hold => db::FILE_HOLD,
            FileStep::Gone => db::FILE_GONE,
        };
        db::set_file_state(&store.conn, &id, next)?;
    }
    ws_client::show_change(&app, stored_message(&session, &id)?);
    Ok(())
}

// ---- Using a file ---------------------------------------------------------------

fn complete(session: &Session, id: &str) -> AppResult<db::FileRow> {
    files::row(session, id).and_then(|row| {
        if row.here { Ok(row) } else { Err(AppError::InvalidInput("This file is not on this computer.".into())) }
    })
}

/// Ask where to save a file, and save it there. Returns the path, or None when the
/// person changed their mind.
#[tauri::command]
pub async fn save_file(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<Option<String>> {
    let session = state.current_session()?;
    let row = complete(&session, &id)?;
    let mut dialog = app.dialog().file().set_file_name(files::safe_name(&row.name));
    if let Ok(dir) = setup::save_dir(&app) {
        dialog = dialog.set_directory(dir);
    }
    #[cfg(any(windows, target_os = "macos"))]
    if let Some(window) = tauri::Manager::get_webview_window(&app, "main") {
        dialog = dialog.set_parent(&window);
    }
    let target = run_blocking(move || {
        let Some(chosen) = dialog.blocking_save_file() else { return Ok(None) };
        let target: PathBuf = chosen.into_path().map_err(|e| AppError::Internal(e.to_string()))?;
        files::export(&session.files, &id, &row, &target)?;
        Ok(Some(target))
    })
    .await?;
    Ok(target.map(|path| remember_saved(&state, path)))
}

/// Open a file with the program that belongs to it.
#[tauri::command]
pub async fn open_file(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<()> {
    let session = state.current_session()?;
    let row = complete(&session, &id)?;
    if !files::can_open(&row.name) {
        return Err(AppError::InvalidInput(
            "This kind of file can be a program, so it is not opened from here. You can save it instead.".into(),
        ));
    }
    let open_dir = files::open_dir(&app)?;
    let copy = run_blocking(move || files::copy_to_open(&open_dir, &session.files, &id, &row)).await?;
    app.opener()
        .open_path(copy.display().to_string(), None::<&str>)
        .map_err(|_| AppError::InvalidInput("There is no program for this kind of file. You can save it instead.".into()))
}

// ---- All files -------------------------------------------------------------------

/// The messages with files, the newest first.
#[tauri::command]
pub async fn list_files(state: State<'_, AppState>) -> AppResult<Vec<MessageDto>> {
    let session = state.current_session()?;
    run_blocking(move || {
        let store = session.db.lock().expect("db lock");
        db::list_files(&store.conn, &store.key, &session.username)
    })
    .await
}

/// Remove files from this computer. Their messages stay, and what the other person sent
/// can be fetched again as long as they have it. Something that has not reached the
/// other person yet is left alone. Returns how many were removed.
#[tauri::command]
pub async fn remove_files(app: AppHandle, state: State<'_, AppState>, ids: Vec<String>) -> AppResult<usize> {
    let session = state.current_session()?;
    run_blocking(move || {
        let mut removed = 0;
        for id in ids {
            let Ok(row) = files::row(&session, &id) else { continue };
            let waiting = row.outgoing && ![db::FILE_ARRIVED, db::FILE_GONE].contains(&row.state);
            if !row.here || waiting {
                continue;
            }
            {
                let store = session.db.lock().expect("db lock");
                db::file_removed(&store.conn, &session.username, &id)?;
            }
            files::remove(&session.files, &id);
            ws_client::show_change(&app, stored_message(&session, &id)?);
            removed += 1;
        }
        Ok(removed)
    })
    .await
}
