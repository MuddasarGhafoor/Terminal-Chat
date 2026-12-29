//! Changes to a message, sent as ordinary encrypted messages.
//!
//! The relay only forwards sealed envelopes, so changing a message must not
//! need anything new from it. A change is a normal message whose decrypted
//! content starts with a header that never occurs in typed text:
//!
//! ```text
//! <GS> E <US> targetId <US> new content     edit
//! <GS> D <US> targetId                      delete for everyone
//! <GS> R <US> targetId <US> emoji           react (no emoji: take it back)
//! <GS> P <US> targetId <US> 1 or 0          pin or unpin
//! <GS> F <US> targetId <US> 1 or 0          the file has arrived, or is not wanted
//! ```
//!
//! Older apps ignore the kinds they do not know.
//!
//! A message that announces a file has a header too. The file itself never goes
//! through the relay (see `files.rs`):
//!
//! ```text
//! <FS> {"key":...,"size":...} <US> name of the file
//! ```
//!
//! Must stay identical to `shared/messageText.ts`.

use serde::{Deserialize, Serialize};

const START: char = '\u{1d}';
const SEP: char = '\u{1f}';
/// Start of the reply header (see `shared/messageText.ts`).
const REPLY_START: char = '\u{1e}';
/// Start of the header of a file.
const FILE_START: char = '\u{1c}';

#[derive(Debug, PartialEq, Eq)]
pub enum Control<'a> {
    Edit { target: &'a str, content: &'a str },
    Delete { target: &'a str },
    React { target: &'a str, emoji: &'a str },
    Pin { target: &'a str, pinned: bool },
    /// The other device has the file, or its person has removed it unseen.
    File { target: &'a str, arrived: bool },
}

impl Control<'_> {
    pub fn target(&self) -> &str {
        match self {
            Control::Edit { target, .. }
            | Control::Delete { target }
            | Control::React { target, .. }
            | Control::Pin { target, .. }
            | Control::File { target, .. } => target,
        }
    }
}

pub fn encode_edit(target: &str, content: &str) -> String {
    format!("{START}E{SEP}{target}{SEP}{content}")
}

pub fn encode_delete(target: &str) -> String {
    format!("{START}D{SEP}{target}")
}

pub fn encode_reaction(target: &str, emoji: &str) -> String {
    format!("{START}R{SEP}{target}{SEP}{emoji}")
}

pub fn encode_pin(target: &str, pinned: bool) -> String {
    format!("{START}P{SEP}{target}{SEP}{}", u8::from(pinned))
}

pub fn encode_file_state(target: &str, arrived: bool) -> String {
    format!("{START}F{SEP}{target}{SEP}{}", u8::from(arrived))
}

/// What a message says about the file it announces.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileHeader {
    /// Base64 of the key the file is sealed with.
    pub key: String,
    /// Size in bytes, before sealing.
    pub size: u64,
    /// Of a picture or a video, so its place can be kept free.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

pub fn encode_file(reply_to: Option<&str>, header: &FileHeader, name: &str) -> serde_json::Result<String> {
    let reply = reply_to.map(|id| format!("{REPLY_START}{id}{SEP}")).unwrap_or_default();
    Ok(format!("{reply}{FILE_START}{}{SEP}{name}", serde_json::to_string(header)?))
}

/// The file a message announces, and its name.
pub fn parse_file(content: &str) -> Option<(FileHeader, &str)> {
    let (header, name) = without_reply(content).strip_prefix(FILE_START)?.split_once(SEP)?;
    Some((serde_json::from_str(header).ok()?, name))
}

/// True for the header of a file, even a broken one.
pub fn is_file(content: &str) -> bool {
    without_reply(content).starts_with(FILE_START)
}

/// Anything short is accepted, since the set of emoji keeps growing. The other
/// app only ever shows it as text.
pub fn is_reaction(emoji: &str) -> bool {
    emoji.len() <= 128 && !emoji.chars().any(|c| c.is_control() || c.is_whitespace())
}

/// True for content that is a control message, even a malformed one. Such
/// content is never shown and never accepted from the composer.
pub fn is_control(content: &str) -> bool {
    content.starts_with(START)
}

pub fn parse(content: &str) -> Option<Control<'_>> {
    let mut parts = content.strip_prefix(START)?.splitn(3, SEP);
    let kind = parts.next()?;
    let target = parts.next().filter(|t| !t.is_empty() && t.len() <= 64)?;
    match (kind, parts.next()) {
        ("E", Some(content)) if !is_control(content) && !is_file(content) => Some(Control::Edit { target, content }),
        ("D", None) => Some(Control::Delete { target }),
        ("R", Some(emoji)) if is_reaction(emoji) => Some(Control::React { target, emoji }),
        ("P", Some("1")) => Some(Control::Pin { target, pinned: true }),
        ("P", Some("0")) => Some(Control::Pin { target, pinned: false }),
        ("F", Some("1")) => Some(Control::File { target, arrived: true }),
        ("F", Some("0")) => Some(Control::File { target, arrived: false }),
        _ => None,
    }
}

fn without_reply(content: &str) -> &str {
    if content.starts_with(REPLY_START) {
        if let Some((_, body)) = content.split_once(SEP) {
            return body;
        }
    }
    content
}

/// The text a person sees: the content without its headers. Of a file that is the
/// name.
pub fn visible_body(content: &str) -> &str {
    let body = without_reply(content);
    match body.strip_prefix(FILE_START).and_then(|rest| rest.split_once(SEP)) {
        Some((_, name)) => name,
        None => body,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edit_and_delete_roundtrip() {
        let edit = encode_edit("id-1", "new\u{1f}text");
        assert_eq!(parse(&edit), Some(Control::Edit { target: "id-1", content: "new\u{1f}text" }));
        let delete = encode_delete("id-2");
        assert_eq!(parse(&delete), Some(Control::Delete { target: "id-2" }));
    }

    #[test]
    fn reactions_and_pins_roundtrip() {
        let react = encode_reaction("id-1", "\u{1f44d}");
        assert_eq!(parse(&react), Some(Control::React { target: "id-1", emoji: "\u{1f44d}" }));
        let take_back = encode_reaction("id-1", "");
        assert_eq!(parse(&take_back), Some(Control::React { target: "id-1", emoji: "" }));
        assert_eq!(parse(&encode_reaction("id-1", "two words")), None);
        let pin = encode_pin("id-1", true);
        assert_eq!(parse(&pin), Some(Control::Pin { target: "id-1", pinned: true }));
        assert_eq!(parse("\u{1d}P\u{1f}id-1\u{1f}2"), None);
    }

    #[test]
    fn normal_and_broken_content_is_not_a_control() {
        assert_eq!(parse("hello"), None);
        assert_eq!(parse("\u{1d}E\u{1f}id-1"), None);
        assert_eq!(parse("\u{1d}X\u{1f}id-1\u{1f}a"), None);
        assert_eq!(parse("\u{1d}D\u{1f}"), None);
        assert!(is_control("\u{1d}anything"));
    }

    #[test]
    fn files_roundtrip_and_show_only_their_name() {
        let header = FileHeader { key: "a2V5".into(), size: 12, width: Some(4), height: None };
        for reply in [None, Some("id-1")] {
            let content = encode_file(reply, &header, "photo.jpg").unwrap();
            let (parsed, name) = parse_file(&content).unwrap();
            assert_eq!((&parsed, name), (&header, "photo.jpg"));
            assert_eq!(visible_body(&content), "photo.jpg");
            assert!(is_file(&content) && !is_control(&content));
            // Nobody can turn a text into a file afterwards.
            assert_eq!(parse(&encode_edit("id-1", &content)), None);
        }
        assert_eq!(parse_file("photo.jpg"), None);
        assert!(is_file("\u{1c}broken") && parse_file("\u{1c}broken").is_none());
        let state = encode_file_state("id-1", true);
        assert_eq!(parse(&state), Some(Control::File { target: "id-1", arrived: true }));
    }

    #[test]
    fn visible_body_drops_the_reply_header() {
        assert_eq!(visible_body("\u{1e}id-1\u{1f}answer"), "answer");
        assert_eq!(visible_body("plain"), "plain");
    }
}
