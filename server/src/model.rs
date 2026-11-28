//! Wire shapes, matching `src/core/types.ts` in the app (see docs/server-api.md).

use serde::{Deserialize, Serialize};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Message {
    pub id: String,
    pub at: String,
    pub t: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub me: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub read: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub sched: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pf: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    pub id: String,
    pub name: String,
    pub pf: String,
    pub prio: i64,
    pub time: String,
    pub unread: i64,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub muted: bool,
    pub msgs: Vec<Message>,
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
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wire_shapes_match_the_app() {
        let m = Message { id: "$1".into(), at: "08:30".into(), t: "hi".into(), me: true, read: false, sched: false, pf: None };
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
    let Some(at) = body.find(MARK) else { return body.to_string() };
    let rest = &body[at + MARK.len()..];
    let kind = rest.split([',', '.', ':']).next().unwrap_or_default().trim().trim_end_matches(" attachment");
    let mut k = kind.chars();
    match k.next() {
        Some(first) => format!("{}{} (couldn't load)", first.to_uppercase(), k.as_str()),
        None => body.to_string(),
    }
}

#[cfg(test)]
mod shown_tests {
    #[test]
    fn rewrites_failed_media_notices() {
        assert_eq!(super::shown_text("* Failed to bridge photo, please view it on the WhatsApp app"), "Photo (couldn't load)");
        assert_eq!(super::shown_text("Failed to bridge video attachment, please view it"), "Video (couldn't load)");
        assert_eq!(super::shown_text("↷ Forwarded

Failed to bridge sticker, view it"), "Sticker (couldn't load)");
        assert_eq!(super::shown_text("see you at 8"), "see you at 8");
    }
}
