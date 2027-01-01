//! Turns a stored Matrix event into the `Message` the app shows: text or caption, photo/video/voice/
//! file/sticker with signed links, the message it answers, link preview, reactions, edited, deleted.

use crate::media::Signer;
use crate::model::{LinkPreview, Media, Message, Reaction, ReplyRef, shown_text, unforward};
use crate::when;
use serde_json::Value;
use std::collections::HashMap;

/// A message row from the store.
pub struct Row {
    pub id: String, pub ts: i64, pub me: bool, pub sender: String, pub body: String,
    pub content: Option<Value>, pub reply_to: Option<String>,
    pub read: bool, pub sched: bool, pub edited: bool, pub deleted: bool,
    /// Our message on the platform: 0 unknown, 1 sent, 2 delivered, -1 failed (store_msgs::set_status).
    pub status: i64,
    /// Earlier texts of an edited message, oldest first.
    pub history: Vec<String>,
}

/// What building a message needs besides its row.
pub struct Ctx<'a> {
    pub signer: &'a Signer,
    pub pf: Option<String>,
    pub group: bool,
    pub names: &'a HashMap<String, String>,
    /// Names the owner saved for members (contact cards), by Matrix id.
    pub people: &'a HashMap<String, String>,
    /// Members' profile photos (mxc), for the face next to their name in groups.
    pub photos: &'a HashMap<String, String>,
    pub reacts: &'a HashMap<String, Vec<(String, i64, bool)>>,
    pub votes: &'a HashMap<String, Vec<crate::poll::Vote>>,
    pub replies: &'a HashMap<String, Row>,
    pub now: chrono::DateTime<chrono::Local>,
}

/// What the WhatsApp bridge posts while it waits for a message it could not decrypt.
const UNREAD_NOTICE: &str = "Decrypting message from WhatsApp failed";
/// Thumbnail box for photos in the chat (the full photo opens on tap).
const THUMB: (u32, u32) = (800, 800);
/// Voice notes: how many loudness bars the app draws.
const WAVE_BARS: usize = 40;

pub fn build(r: &Row, cx: &Ctx) -> Message {
    let at = if r.sched { crate::cond::label_of(r.ts).map_or_else(|| when::due_label(r.ts, cx.now), str::to_string) } else { when::label(r.ts, cx.now) };
    let who = (cx.group && !r.me).then(|| name_of(&r.sender, cx.names));
    let (uid, face) = if cx.group && !r.me {
        (Some(r.sender.clone()), cx.photos.get(&r.sender).and_then(|p| cx.signer.path(p, Some((64, 64)))))
    } else { (None, None) };
    let mut m = Message {
        id: r.id.clone(), at, ts: (!r.sched).then_some(r.ts), me: r.me, who, read: r.read, sched: r.sched,
        pf: cx.pf.clone(), edited: r.edited, deleted: r.deleted, uid, face,
        tick: (r.me && !r.sched).then(|| match r.status { -1 => "failed", 2 => "delivered", 1 => "sent", _ => "" }).filter(|t| !t.is_empty()),
        ..Default::default()
    };
    // A message the bridge could not read at first arrives as a notice, then as an edit: that is not an earlier text.
    m.was = r.history.iter().filter(|h| !h.starts_with(UNREAD_NOTICE))
        .map(|h| unforward(&shown_text(&strip_reply_fallback(h))).1).collect();
    let Some(c) = &r.content else { m.t = r.body.clone(); return m };
    m.call = crate::calls::of(c, &r.body);
    m.notice = c["msgtype"] == "m.notice" && m.call.is_none();
    m.media = media(c, cx.signer);
    let text = if m.media.is_some() { shown_text(&caption(c)) } else { shown_text(&strip_reply_fallback(&r.body)) };
    (m.fwd, m.t) = unforward(&text);
    m.tags = crate::tags::of(c, &m.t, cx.names, cx.people, cx.photos, cx.signer);
    // The bridge re-sends a photo or file as an edit when it fetches it again; only a changed text is an edit.
    // A call whose outcome came later is not an edited text either.
    if m.call.is_some() { m.was.clear() }
    m.edited = r.edited && !m.was.is_empty();
    m.preview = preview(c, cx.signer);
    m.clip = crate::clips::first_clip(&m.t).or_else(|| m.preview.as_ref().and_then(|p| crate::clips::clip_url(&p.url)));
    m.poll = crate::poll::view(c, cx.votes.get(&r.id).map(Vec::as_slice).unwrap_or_default())
        .or_else(|| crate::poll::from_fallback(&r.body));
    if m.poll.is_some() { m.t = String::new() }
    m.reply = r.reply_to.as_ref().and_then(|id| cx.replies.get(id)).map(|t| reply_ref(t, cx.names));
    m.reacts = cx.reacts.get(&r.id).map(|v| v.iter().map(|(k, n, me)| Reaction { k: k.clone(), n: *n, me: *me }).collect()).unwrap_or_default();
    m
}

pub fn name_of(user: &str, names: &HashMap<String, String>) -> String {
    names.get(user).cloned().unwrap_or_else(|| user.trim_start_matches('@').split(':').next().unwrap_or(user).to_string())
}

fn reply_ref(t: &Row, names: &HashMap<String, String>) -> ReplyRef {
    let who = Some(if t.me { "You".to_string() } else { name_of(&t.sender, names) });
    if t.deleted { return ReplyRef { id: t.id.clone(), who, t: "Deleted message".into(), kind: None } }
    if let Some(call) = t.content.as_ref().and_then(|c| crate::calls::of(c, &t.body)) {
        return ReplyRef { id: t.id.clone(), who, t: call.label(), kind: None }
    }
    let (text, kind) = match &t.content {
        Some(c) => match media_kind(c) {
            Some(k) => (shown_text(&caption(c)), Some(k)),
            None => (shown_text(&strip_reply_fallback(&t.body)), None),
        },
        None => (t.body.clone(), None),
    };
    ReplyRef { id: t.id.clone(), who, t: unforward(&text).1, kind }
}

/// Old Matrix clients put the quoted message in front ("> <@a:b> hi\n\nreply"); the app shows its own quote.
pub(crate) fn strip_reply_fallback(body: &str) -> String {
    if !body.starts_with("> ") { return body.to_string() }
    body.split_once("\n\n").map(|(_, rest)| rest.to_string()).unwrap_or_else(|| body.to_string())
}

/// A media message's own text. Matrix puts the file name in `body` unless a separate `filename` is given.
pub(crate) fn caption(c: &Value) -> String {
    let body = c["body"].as_str().unwrap_or_default();
    match c["filename"].as_str() { Some(f) if f != body => body.to_string(), _ => String::new() }
}

pub(crate) fn media_kind(c: &Value) -> Option<&'static str> {
    if c["_t"] == "m.sticker" { return Some("sticker") }
    Some(match c["msgtype"].as_str()? {
        "m.image" => "image",
        "m.video" if c["info"]["fi.mau.gif"] == true => "gif", // a GIF sent as a looping, silent video
        "m.video" => "video",
        "m.audio" if c.get("org.matrix.msc3245.voice").is_some() => "voice",
        "m.audio" => "audio",
        "m.file" => "file",
        _ => return None,
    })
}

fn media(c: &Value, signer: &Signer) -> Option<Media> {
    let kind = media_kind(c)?;
    let url = c["url"].as_str()?; // encrypted media ("file") does not occur in bridged rooms
    let info = &c["info"];
    let thumb = match kind {
        "image" => signer.path(url, Some(THUMB)),
        "video" | "gif" => info["thumbnail_url"].as_str().and_then(|t| signer.path(t, None)),
        _ => None,
    };
    let name = c["filename"].as_str().or_else(|| c["body"].as_str()).filter(|n| !n.is_empty()).map(str::to_string);
    Some(Media {
        kind, src: signer.path(url, None)?, thumb,
        mime: info["mimetype"].as_str().map(str::to_string),
        w: info["w"].as_i64(), h: info["h"].as_i64(), dur: info["duration"].as_i64(),
        name: (kind == "file" || kind == "audio").then_some(name).flatten(), size: info["size"].as_i64(),
        wave: wave(&c["org.matrix.msc1767.audio"]["waveform"]),
    })
}

/// Loudness samples (0..1024 in Matrix) squeezed into WAVE_BARS bars of 0..1.
fn wave(v: &Value) -> Vec<f32> {
    let raw: Vec<f32> = v.as_array().into_iter().flatten().filter_map(Value::as_f64).map(|x| (x / 1024.0).clamp(0.0, 1.0) as f32).collect();
    if raw.len() <= WAVE_BARS { return raw }
    (0..WAVE_BARS).map(|i| {
        let a = i * raw.len() / WAVE_BARS;
        let b = ((i + 1) * raw.len() / WAVE_BARS).max(a + 1);
        raw[a..b].iter().copied().fold(0.0, f32::max)
    }).collect()
}

/// The link preview the sender's app made (the bridge passes it on as com.beeper.linkpreviews).
fn preview(c: &Value, signer: &Signer) -> Option<LinkPreview> {
    let p = c["com.beeper.linkpreviews"].as_array()?.first()?;
    let url = p["matched_url"].as_str().or_else(|| p["og:url"].as_str())?.to_string();
    let s = |k: &str| p[k].as_str().filter(|v| !v.is_empty()).map(str::to_string);
    let img = p["og:image"].as_str().and_then(|i| signer.path(i, Some((600, 600))));
    let (title, desc) = (s("og:title"), s("og:description"));
    (title.is_some() || desc.is_some() || img.is_some()).then_some(LinkPreview { url, title, desc, img })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn row(content: Value) -> Row {
        Row { id: "$1".into(), ts: 1000, me: false, sender: "@a:h".into(), body: content["body"].as_str().unwrap_or("").into(),
              content: Some(content), reply_to: None, read: false, sched: false, edited: false, deleted: false, status: 0, history: vec![] }
    }

    #[test]
    fn builds_media_previews_and_names() {
        let signer = Signer::new(&["k".repeat(24)]);
        let names = HashMap::from([("@a:h".to_string(), "Maya".to_string())]);
        let (reacts, replies, votes) = (HashMap::new(), HashMap::new(), HashMap::new());
        let cx = Ctx { signer: &signer, pf: Some("wa".into()), group: true, names: &names, people: &names, photos: &HashMap::new(), reacts: &reacts, votes: &votes, replies: &replies, now: chrono::Local::now() };
        let voice = build(&row(json!({ "msgtype": "m.audio", "body": "", "filename": "v.ogg", "url": "mxc://h/v",
            "info": { "duration": 64000 }, "org.matrix.msc3245.voice": {}, "org.matrix.msc1767.audio": { "waveform": [0, 512, 1024] } })), &cx);
        let md = voice.media.unwrap();
        assert_eq!((md.kind, md.dur, md.wave), ("voice", Some(64000), vec![0.0, 0.5, 1.0]));
        assert_eq!(voice.who.as_deref(), Some("Maya"));
        let photo = build(&row(json!({ "msgtype": "m.image", "body": "look", "filename": "a.jpg", "url": "mxc://h/p", "info": { "w": 10, "h": 5 } })), &cx);
        assert_eq!(photo.t, "look");
        assert!(photo.media.unwrap().thumb.unwrap().contains("&w=800"));
        let link = build(&row(json!({ "msgtype": "m.text", "body": "see https://x.y",
            "com.beeper.linkpreviews": [{ "matched_url": "https://x.y", "og:title": "X" }] })), &cx);
        assert_eq!(link.preview.unwrap().title.as_deref(), Some("X"));
        let sticker = build(&row(json!({ "_t": "m.sticker", "body": "smile", "url": "mxc://h/s" })), &cx);
        let mut rung = row(json!({ "msgtype": "m.text", "body": "Missed voice call", "com.beeper.action_message": { "type": "call", "call_type": "voice" } }));
        (rung.edited, rung.history) = (true, vec!["Incoming voice call. Use the WhatsApp app to answer.".into()]);
        let rung = build(&rung, &cx);
        assert_eq!((rung.call.unwrap().end, rung.edited, rung.was.len()), (Some("missed"), false, 0));
        let gif = build(&row(json!({ "msgtype": "m.video", "body": "GIF", "url": "mxc://h/g", "info": { "fi.mau.gif": true } })), &cx);
        assert_eq!(gif.media.unwrap().kind, "gif");
        assert_eq!((sticker.media.unwrap().kind, sticker.t.as_str()), ("sticker", ""));
        assert_eq!(wave(&json!((0..400).collect::<Vec<i32>>())).len(), WAVE_BARS);
    }
}
