//! One message as plain words for the AI: its text on one line, or what kind of media, poll or forward it is.

use crate::ai_names::ME;
use crate::msgview::{caption, media_kind, strip_reply_fallback};
use serde_json::Value;

/// Someone without a saved name: "+4917…" for a WhatsApp number, else the account's own id.
pub(crate) fn unnamed(user: &str) -> String {
    let local = user.trim_start_matches('@').split(':').next().unwrap_or(user);
    let id = local.split_once('_').map_or(local, |p| p.1);
    if local.starts_with("whatsapp_lid") { "Unknown number".into() }
    else if local.starts_with("whatsapp_") && id.chars().all(|c| c.is_ascii_digit()) { format!("+{id}") }
    else { id.to_string() }
}

/// Text on one line, so nothing in a message can look like another message.
pub(crate) fn flat(s: &str, max: usize) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= max { one } else { one.chars().take(max).chain(['…']).collect() }
}

/// What a message says in words: its text, or what kind of media it is with its caption (or a voice note's words).
pub(crate) fn said(content: Option<&Value>, body: &str, votes: &[crate::poll::Vote], heard: impl Fn() -> Option<String>) -> String {
    let clean = |t: &str| {
        let (forwarded, t) = crate::model::unforward(&crate::model::shown_text(t));
        if forwarded { format!("[forwarded] {t}").trim_end().to_string() } else { t }
    };
    let Some(c) = content else { return clean(body) };
    if let Some(p) = crate::poll::view(c, votes) {
        let opts = p.opts.iter().map(|o| if o.who.is_empty() { o.t.clone() } else {
            format!("{} ({}: {})", o.t, o.n, o.who.iter().enumerate().map(|(i, w)| if o.me && i == 0 { ME } else { w }).collect::<Vec<_>>().join(", "))
        });
        return format!("[poll] {} Options: {}{}", p.q, opts.collect::<Vec<_>>().join(" / "), if p.voters == 0 { " (no votes)" } else { "" });
    }
    let Some(kind) = media_kind(c) else { return clean(&strip_reply_fallback(body)) };
    let extra = match kind {
        "voice" => heard().unwrap_or_default(),
        "file" => format!("{} {}", c["filename"].as_str().or(c["body"].as_str()).unwrap_or(""), clean(&caption(c))),
        "sticker" => String::new(),
        _ => clean(&caption(c)),
    };
    format!("[{}] {}", match kind { "image" => "photo", "voice" => "voice message", k => k }, extra.trim()).trim_end().to_string()
}
