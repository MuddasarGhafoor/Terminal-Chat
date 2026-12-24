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
//! ```
//!
//! Older apps ignore the kinds they do not know.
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
    React { target: &'a str, emoji: &'a str },
    Pin { target: &'a str, pinned: bool },
}

impl Control<'_> {
    pub fn target(&self) -> &str {
        match self {
            Control::Edit { target, .. }
            | Control::Delete { target }
            | Control::React { target, .. }
            | Control::Pin { target, .. } => target,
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
        ("E", Some(content)) if !is_control(content) => Some(Control::Edit { target, content }),
        ("D", None) => Some(Control::Delete { target }),
        ("R", Some(emoji)) if is_reaction(emoji) => Some(Control::React { target, emoji }),
        ("P", Some("1")) => Some(Control::Pin { target, pinned: true }),
        ("P", Some("0")) => Some(Control::Pin { target, pinned: false }),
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
    fn visible_body_drops_the_reply_header() {
        assert_eq!(visible_body("\u{1e}id-1\u{1f}answer"), "answer");
        assert_eq!(visible_body("plain"), "plain");
    }
}
