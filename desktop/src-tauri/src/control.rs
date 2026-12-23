//! Edits and deletions, sent as ordinary encrypted messages.
//!
//! The relay only forwards sealed envelopes, so changing a message must not
//! need anything new from it. An edit or deletion is a normal message whose
//! decrypted content starts with a header that never occurs in typed text:
//!
//! ```text
//! <GS> E <US> targetId <US> new content     edit
//! <GS> D <US> targetId                      delete for everyone
//! ```
//!
//! Must stay identical to `shared/messageText.ts`.

const START: char = '\u{1d}';
const SEP: char = '\u{1f}';
/// Start of the reply header (see `shared/messageText.ts`).
const REPLY_START: char = '\u{1e}';

#[derive(Debug, PartialEq, Eq)]
pub enum Control<'a> {
    Edit { target: &'a str, content: &'a str },
    Delete { target: &'a str },
}

impl Control<'_> {
    pub fn target(&self) -> &str {
        match self {
            Control::Edit { target, .. } | Control::Delete { target } => target,
        }
    }
}

pub fn encode_edit(target: &str, content: &str) -> String {
    format!("{START}E{SEP}{target}{SEP}{content}")
}

pub fn encode_delete(target: &str) -> String {
    format!("{START}D{SEP}{target}")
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
        ("E", Some(content)) if !is_control(content) => Some(Control::Edit { target, content }),
        ("D", None) => Some(Control::Delete { target }),
        _ => None,
    }
}

/// The text a person sees: the content without its reply header.
pub fn visible_body(content: &str) -> &str {
    if content.starts_with(REPLY_START) {
        if let Some((_, body)) = content.split_once(SEP) {
            return body;
        }
    }
    content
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
    fn normal_and_broken_content_is_not_a_control() {
        assert_eq!(parse("hello"), None);
        assert_eq!(parse("\u{1d}E\u{1f}id-1"), None);
        assert_eq!(parse("\u{1d}X\u{1f}id-1\u{1f}a"), None);
        assert_eq!(parse("\u{1d}D\u{1f}"), None);
        assert!(is_control("\u{1d}anything"));
    }

    #[test]
    fn visible_body_drops_the_reply_header() {
        assert_eq!(visible_body("\u{1e}id-1\u{1f}answer"), "answer");
        assert_eq!(visible_body("plain"), "plain");
    }
}
