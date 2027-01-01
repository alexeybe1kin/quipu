//! Phone calls in a chat. Quipu does not carry calls: each bridge leaves a line in the chat, and this turns that
//! line into a `Call` the app draws as a card. What is known differs by app: WhatsApp only says that a call came in,
//! Instagram and Telegram also say how it ended and how long it took. Nothing is guessed: what the bridge did not
//! say stays empty. A tap on the card opens the person in their own app, where calling is possible.

use crate::App;
use crate::api::{Res, internal, msg_room};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Call {
    /// "voice" or "video", when the app said which.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
    /// "missed", "declined" or "ended", when the app said how it went.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secs: Option<i64>,
}

impl Call {
    /// One line for a quote of it: "Missed voice call", "Video call", "Call".
    pub fn label(&self) -> String {
        let what = match self.kind { Some(k) => format!("{k} call"), None => "call".into() };
        let s = if self.end == Some("missed") { format!("missed {what}") } else { what };
        s[..1].to_uppercase() + &s[1..]
    }
}

/// The call a bridge's message stands for; `None` for anything a person could have typed.
pub fn of(c: &Value, body: &str) -> Option<Call> {
    let action = &c["com.beeper.action_message"];
    let low = body.trim().to_lowercase();
    if action["type"] == "call" {
        let kind = match action["call_type"].as_str() { Some("video") => Some("video"), Some("voice" | "audio") => Some("voice"), _ => None };
        let secs = in_brackets(&low).and_then(clock_secs);
        let end = if low.contains("missed") { Some("missed") } else if low.contains("declined") { Some("declined") }
            else if secs.is_some() || low.ends_with(" ended") { Some("ended") } else { None };
        return Some(Call { kind, end, secs });
    }
    // Telegram's bridge marks nothing: its notices read "Call missed" or "Video call ended (1 minute and 5 seconds)".
    if c["msgtype"] != "m.notice" { return None }
    let (kind, rest) = match low.strip_prefix("video call ") { Some(r) => ("video", r), None => ("voice", low.strip_prefix("call ")?) };
    let end = match rest.split(" (").next()? { "missed" => "missed", "rejected" => "declined", "ended" | "disconnected" => "ended", _ => return None };
    Some(Call { kind: Some(kind), end: Some(end), secs: in_brackets(rest).and_then(word_secs) })
}

fn in_brackets(s: &str) -> Option<&str> { s.strip_suffix(')')?.rsplit_once('(').map(|p| p.1) }

/// "1:05" or "1:02:03" in seconds.
fn clock_secs(s: &str) -> Option<i64> {
    if !s.contains(':') { return None }
    s.split(':').try_fold(0i64, |sum, p| p.parse::<u32>().ok().map(|n| sum * 60 + i64::from(n)))
}

/// "1 hour, 2 minutes and 5 seconds" in seconds.
fn word_secs(s: &str) -> Option<i64> {
    let text = s.replace(',', " ").replace(" and ", " ");
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.is_empty() || words.len() % 2 != 0 { return None }
    words.chunks(2).try_fold(0i64, |sum, p| {
        let unit = match p[1].trim_end_matches('s') { "second" => 1, "minute" => 60, "hour" => 3600, "day" => 86_400, _ => return None };
        p[0].parse::<u32>().ok().map(|n| sum + i64::from(n) * unit)
    })
}

/// The address that opens this person in their app, from the bridge's `identifiers`.
fn link(pf: &str, ids: &[String]) -> Option<String> {
    let name = |kind: &str| ids.iter().filter_map(|i| i.strip_prefix(kind)).find_map(crate::lookup::clean_handle);
    let phone = || ids.iter().filter_map(|i| i.strip_prefix("tel:"))
        .map(|p| p.chars().filter(char::is_ascii_digit).collect::<String>()).find(|p| (7..=15).contains(&p.len()));
    match pf {
        "wa" => phone().map(|p| format!("https://wa.me/{p}")),
        "ig" => name("instagram:").map(|h| format!("https://ig.me/m/{h}")),
        "tg" => name("telegram:").map(|h| format!("https://t.me/{h}")).or_else(|| phone().map(|p| format!("https://t.me/+{p}"))),
        _ => None,
    }
}

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/chats/{id}/messages/{mid}/call-link", get(call_link)) }

#[derive(Serialize)]
struct Link { url: String }

async fn call_link(State(app): State<Arc<App>>, Path((id, mid)): Path<(String, String)>) -> Res<Json<Link>> {
    let room = msg_room(&app, &id, &mid)?;
    let found = crate::identity::identifiers(&app, &room).await.map_err(internal)?;
    found.and_then(|(pf, ids)| link(&pf, &ids)).map(|url| Json(Link { url }))
        .ok_or((StatusCode::NOT_FOUND, "No link to them in that app".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn call(kind: Option<&'static str>, end: Option<&'static str>, secs: Option<i64>) -> Option<Call> { Some(Call { kind, end, secs }) }

    #[test]
    fn reads_each_bridges_call_lines() {
        let act = |t: Value, body: &str| of(&json!({ "msgtype": "m.text", "com.beeper.action_message": t }), body);
        assert_eq!(act(json!({ "type": "call" }), "Incoming call. Use the WhatsApp app to answer."), call(None, None, None));
        assert_eq!(act(json!({ "type": "call", "call_type": "video" }), "Incoming video call. Use the WhatsApp app to answer."), call(Some("video"), None, None));
        assert_eq!(act(json!({ "type": "call", "call_type": "voice" }), "Missed audio call"), call(Some("voice"), Some("missed"), None));
        assert_eq!(act(json!({ "type": "call", "call_type": "voice" }), "Audio call (1:02:03)"), call(Some("voice"), Some("ended"), Some(3723)));
        assert_eq!(act(json!({ "type": "call", "call_type": "voice" }), "Declined voice call"), call(Some("voice"), Some("declined"), None));
        assert_eq!(act(json!({ "type": "call", "call_type": "voice" }), "Voice call ended"), call(Some("voice"), Some("ended"), None));
        let note = |body: &str| of(&json!({ "msgtype": "m.notice" }), body);
        assert_eq!(note("Call missed"), call(Some("voice"), Some("missed"), None));
        assert_eq!(note("Call rejected"), call(Some("voice"), Some("declined"), None));
        assert_eq!(note("Video call ended (1 minute and 5 seconds)"), call(Some("video"), Some("ended"), Some(65)));
        assert_eq!(note("Call me later"), None);
        assert_eq!(of(&json!({ "msgtype": "m.text" }), "Call missed"), None, "a person can type this");
    }

    #[test]
    fn links_to_the_person_in_their_app() {
        let ids = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(link("wa", &ids(&["tel:+972501234567"])).as_deref(), Some("https://wa.me/972501234567"));
        assert_eq!(link("ig", &ids(&["instagram:some.name"])).as_deref(), Some("https://ig.me/m/some.name"));
        assert_eq!(link("tg", &ids(&["tel:+4915112345678"])).as_deref(), Some("https://t.me/+4915112345678"));
        assert_eq!(link("tg", &ids(&["tel:+4915112345678", "telegram:Kenji_1"])).as_deref(), Some("https://t.me/kenji_1"));
        assert_eq!(link("wa", &[]), None);
    }
}
