//! Wire shapes, matching `src/core/types.ts` in the app (see docs/server-api.md).

use serde::{Deserialize, Serialize};

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Message {
    pub id: String,
    pub at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ts: Option<i64>,
    pub t: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub me: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub who: Option<String>,
    /// In groups: the sender's id (to open your chat with them) and their photo.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub read: bool,
    /// Our message on the platform: "sent", "delivered" or "failed" (none: not reported yet).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tick: Option<&'static str>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub sched: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pf: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<Media>,
    /// A recording's words, once they are written out (listen.rs does that as it arrives).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<crate::speech::Heard>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply: Option<ReplyRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<LinkPreview>,
    /// A TikTok or Instagram video link the server can fetch and play (POST /v1/clips).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clip: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub reacts: Vec<Reaction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<Poll>,
    /// A phone call the app told about (calls.rs).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub call: Option<crate::calls::Call>,
    /// Earlier versions of an edited message, oldest first.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub was: Vec<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub edited: bool,
    /// Forwarded on the platform (WhatsApp writes "↷ Forwarded" in front of the text; Quipu shows a small label).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub fwd: bool,
    /// People tagged in the text (tags.rs).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<crate::tags::Tag>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub deleted: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub notice: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Media {
    pub kind: &'static str,
    pub src: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumb: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub w: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub h: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dur: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<i64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub wave: Vec<f32>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ReplyRef {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub who: Option<String>,
    pub t: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct LinkPreview {
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub desc: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub img: Option<String>,
}

/// A poll: the question, each option with its vote count, and whether more than one answer is allowed.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Poll {
    pub q: String,
    pub opts: Vec<PollOpt>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub multi: bool,
    pub voters: i64,
    /// A poll that arrived as text before real polls were on: shown, but votes are not known here.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub old: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct PollOpt {
    pub id: String,
    pub t: String,
    pub n: i64,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub me: bool,
    /// Who chose it ("You" for the owner), for "View votes".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub who: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Reaction {
    pub k: String,
    pub n: i64,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub me: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    pub id: String,
    pub name: String,
    pub pf: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub photo: Option<String>,
    /// One-to-one: they are in an app's or the phone's address book, so the name is the owner's (address_book.rs).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub saved: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub group: bool,
    pub prio: i64,
    pub time: String,
    pub unread: i64,
    /// In a one-to-one chat: the other person's account (for their contact card).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub peer: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub muted: bool,
    /// Archived (on the phone or in Quipu): shown in the Archived list, not the inbox.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub archived: bool,
    pub msgs: Vec<Message>,
    /// A linked person's chat on several apps: every app it spans (merge.rs).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pfs: Vec<String>,
    /// ...and the rooms it is made of, so the apps drop their separate rows.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rooms: Vec<String>,
    /// The owner's per-chat switches: Ask AI and the emergency check never read it; it gets through Do not
    /// disturb; no read receipts are sent for it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub ai_off: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub dnd_pass: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub no_receipts: bool,
    /// How far the owner trusts this person: "trusted" (no scam check, no send guard) or "careful" (the app asks
    /// the send guard before each message); absent when not set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trust: Option<String>,
    /// The owner hid this chat's scam check from Home.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub scam_hidden: bool,
    /// "em" while the chat has an emergency from the last 24 hours the owner has not handled (emergency.rs).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flag: Option<String>,
    /// ...and the AI's one-sentence reason for it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub em_reason: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Modes {
    pub reach: String,
    pub until: String,
    pub offline: bool,
    pub soft_landing: bool,
}

impl Default for Modes {
    fn default() -> Self {
        Self { reach: "all".into(), until: "Until I turn it off".into(), offline: false, soft_landing: true }
    }
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModesPatch {
    pub reach: Option<String>,
    pub until: Option<String>,
    pub offline: Option<bool>,
    pub soft_landing: Option<bool>,
}

impl Modes {
    pub fn apply(&self, p: ModesPatch) -> Result<Modes, String> {
        let reach = p.reach.unwrap_or_else(|| self.reach.clone());
        if !["all", "dnd", "never"].contains(&reach.as_str()) {
            return Err(format!("unknown reach {reach:?}"));
        }
        Ok(Modes {
            reach,
            until: p.until.unwrap_or_else(|| self.until.clone()),
            offline: p.offline.unwrap_or(self.offline),
            soft_landing: p.soft_landing.unwrap_or(self.soft_landing),
        })
    }
}

#[derive(Deserialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum BlockScope {
    Hide,
    Platform { pf: String },
    Everywhere,
}

/// A live event for the app (`ServerEvent`).
#[derive(Serialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    Message { #[serde(rename = "chatId")] chat_id: String, message: Message },
    Typing { #[serde(rename = "chatId")] chat_id: String, typing: bool },
    Read { #[serde(rename = "chatId")] chat_id: String, #[serde(rename = "messageId")] message_id: String },
    Chat { chat: Chat },
    /// A notification someone should see (already checked against mutes and Modes): for the Android
    /// service that keeps Quipu connected. The open apps ignore it and decide for themselves.
    Notify { #[serde(rename = "chatId")] chat_id: String, id: String, title: String, body: String },
    /// The owner's chat lists changed (all of them).
    Lists { lists: Vec<crate::lists::ChatList> },
    /// The owner's own name or photo changed.
    Me { me: crate::profile::Me },
    /// A piece of an Ask AI answer: `text` pieces in order, then `done` (with `error` when it failed,
    /// else `read`: a line on which messages it is based on).
    Ai { id: String, #[serde(skip_serializing_if = "Option::is_none")] text: Option<String>, done: bool,
        #[serde(skip_serializing_if = "Option::is_none")] error: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")] read: Option<String> },
    /// A voice message being written out: all its words so far (each event replaces the last), then `done`.
    Transcript { #[serde(rename = "chatId")] chat_id: String, #[serde(rename = "messageId")] message_id: String, text: String, lang: String, done: bool },
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wire_shapes_match_the_app() {
        let m = Message { id: "$1".into(), at: "08:30".into(), t: "hi".into(), me: true, ..Default::default() };
        assert_eq!(serde_json::to_string(&m).unwrap(), r#"{"id":"$1","at":"08:30","t":"hi","me":true}"#);
        let e = Event::Read { chat_id: "!r".into(), message_id: "$1".into() };
        assert_eq!(serde_json::to_string(&e).unwrap(), r#"{"type":"read","chatId":"!r","messageId":"$1"}"#);
        assert_eq!(serde_json::from_str::<BlockScope>(r#"{"kind":"platform","pf":"wa"}"#).unwrap(), BlockScope::Platform { pf: "wa".into() });
        let modes = Modes::default().apply(ModesPatch { reach: Some("dnd".into()), ..Default::default() }).unwrap();
        assert_eq!(serde_json::to_value(&modes).unwrap()["softLanding"], true);
        assert!(Modes::default().apply(ModesPatch { reach: Some("x".into()), ..Default::default() }).is_err());
    }
}

/// A bridge that cannot fetch a photo or file posts "Failed to bridge photo, please view it on the
/// WhatsApp app" (WhatsApp no longer serves old media). Quipu shows that as a plain line instead.
pub fn shown_text(body: &str) -> String {
    const MARK: &str = "Failed to bridge "; // may follow a "Forwarded" line
    let Some(at) = body.find(MARK) else { return unmark(&body.replace(" (WA)", "")) };
    let rest = body[at + MARK.len()..].to_lowercase();
    const KINDS: [(&str, &str); 8] = [("photo", "Photo"), ("image", "Photo"), ("video", "Video"), ("sticker", "Sticker"),
        ("voice", "Voice message"), ("audio", "Audio"), ("gif", "GIF"), ("file", "File")];
    let kind = KINDS.iter().find(|(k, _)| rest.starts_with(k)).map(|(_, n)| *n).unwrap_or("Media");
    format!("{kind} (couldn't load)")
}

/// The WhatsApp bridge puts "↷ Forwarded" and a blank line in front of a forwarded message's text.
/// Returns whether it was there, and the text without it.
pub fn unforward(text: &str) -> (bool, String) {
    match text.strip_prefix("↷ Forwarded") {
        Some(rest) => (true, rest.trim_start_matches(['\n', '\r', ' ']).to_string()),
        None => (false, text.to_string()),
    }
}

/// The Instagram bridge writes shared posts and reels as Markdown: "**caption**\n[url](url?tracking…)".
/// Shows the link once, without its tracking query, and drops the bold markers.
fn unmark(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some(open) = rest.find('[') {
        let (before, tail) = rest.split_at(open);
        out.push_str(before);
        let link = tail.find("](").and_then(|mid| {
            let close = tail[mid + 2..].find(')')? + mid + 2;
            let (label, url) = (&tail[1..mid], &tail[mid + 2..close]);
            (url.starts_with("http") && !label.contains('\n')).then_some((label, close))
        });
        match link {
            Some((label, close)) => {
                let bare = label.starts_with("http");
                out.push_str(if bare { label.split('?').next().unwrap_or(label) } else { label });
                rest = &tail[close + 1..];
            }
            None => { out.push('['); rest = &tail[1..]; }
        }
    }
    out.push_str(rest);
    out.replace("**", "")
}

#[cfg(test)]
mod shown_tests {
    #[test]
    fn rewrites_failed_media_notices() {
        assert_eq!(super::shown_text("* Failed to bridge photo, please view it on the WhatsApp app"), "Photo (couldn't load)");
        assert_eq!(super::shown_text("Failed to bridge video attachment, please view it"), "Video (couldn't load)");
        assert_eq!(super::shown_text("↷ Forwarded

Failed to bridge sticker, view it"), "Sticker (couldn't load)");
        assert_eq!(super::shown_text("Failed to bridge media after re-requesting it from your phone"), "Media (couldn't load)");
        assert_eq!(super::shown_text("Failed to bridge voice message, view it"), "Voice message (couldn't load)");
        assert_eq!(super::shown_text("Maya (WA) sent history"), "Maya sent history");
        assert_eq!(super::shown_text("see you at 8"), "see you at 8");
    }

    #[test]
    fn forwarded_mark_becomes_a_flag() {
        assert_eq!(super::unforward("↷ Forwarded\n\n"), (true, String::new()));
        assert_eq!(super::unforward("↷ Forwarded\n\nshifts tomorrow"), (true, "shifts tomorrow".into()));
        assert_eq!(super::unforward("I forwarded it ↷ Forwarded"), (false, "I forwarded it ↷ Forwarded".into()));
    }

    #[test]
    fn cleans_instagram_markdown() {
        let reel = "[https://www.instagram.com/reel/Dg1/](https://www.instagram.com/reel/Dg1/?id=4&is_sponsored=false)";
        assert_eq!(super::shown_text(reel), "https://www.instagram.com/reel/Dg1/");
        assert_eq!(super::shown_text("**nice post**\n[https://x.co/p/1/](https://x.co/p/1/?a=b)"), "nice post\nhttps://x.co/p/1/");
        assert_eq!(super::shown_text("see [the docs](https://x.co/d) now"), "see the docs now");
        assert_eq!(super::shown_text("a [b] c (d)"), "a [b] c (d)");
        assert_eq!(super::shown_text("[x](not a url)"), "[x](not a url)");
    }
}
