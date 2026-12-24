//! Sending a photo, video, audio or any other file from the app's attach button.
//! `POST /v1/chats/{id}/file?name=…&w=…&h=…&text=…&pf=…&replyTo=…` with the file's bytes as the body and its type in
//! Content-Type. The file goes to the Matrix server once; the chat's bridge delivers it to the app.

use crate::App;
use crate::api::{Res, bad, internal, upstream};
use crate::model::Message;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

/// WhatsApp takes documents up to 2 GB, but everything passes through this small server's memory.
const MAX_FILE: usize = 64 * 1024 * 1024;
const MAX_NAME: usize = 120;
const MAX_CAPTION: usize = 4000;
const MAX_SIDE: u32 = 20_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ask {
    #[serde(default)] name: String,
    #[serde(default)] text: String,
    w: Option<u32>,
    h: Option<u32>,
    pf: Option<String>,
    reply_to: Option<String>,
}

/// A file name safe to show and store: no folders, no control characters, not too long.
fn clean_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or("");
    let out: String = last.chars().filter(|c| !c.is_control()).take(MAX_NAME).collect();
    let out = out.trim().trim_matches('.').to_string();
    if out.is_empty() { "file".into() } else { out }
}

/// "type/subtype" in plain letters, or the generic type for anything else.
fn clean_mime(kind: &str) -> String {
    let kind = kind.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    let ok = kind.split_once('/').is_some_and(|(a, b)| {
        let part = |s: &str| !s.is_empty() && s.len() <= 60 && s.chars().all(|c| c.is_ascii_alphanumeric() || "+-._".contains(c));
        part(a) && part(b)
    });
    if ok { kind } else { "application/octet-stream".into() }
}

/// The Matrix message for an uploaded file: photo, video, audio or document by its type.
fn content(url: &str, mime: &str, name: &str, caption: &str, size: usize, side: Option<(u32, u32)>) -> Value {
    let msgtype = match mime.split('/').next() {
        Some("image") => "m.image", Some("video") => "m.video", Some("audio") => "m.audio", _ => "m.file",
    };
    let mut info = json!({ "mimetype": mime, "size": size });
    if let (Some((w, h)), true) = (side, msgtype == "m.image" || msgtype == "m.video") {
        info["w"] = json!(w);
        info["h"] = json!(h);
    }
    json!({ "msgtype": msgtype, "body": if caption.is_empty() { name } else { caption }, "filename": name, "url": url, "info": info })
}

async fn send(State(app): State<Arc<App>>, Path(id): Path<String>, Query(q): Query<Ask>, headers: HeaderMap, body: Bytes) -> Res<Json<Message>> {
    if !app.store().has_room(&id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    if body.is_empty() { return Err(bad("The file is empty")) }
    if body.len() > MAX_FILE { return Err(bad("The file must be under 64 MB")) }
    let caption = q.text.trim();
    if caption.chars().count() > MAX_CAPTION { return Err(bad("The caption is too long")) }
    let mime = clean_mime(headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default());
    let name = clean_name(&q.name);
    let side = q.w.zip(q.h).filter(|(w, h)| (1..=MAX_SIDE).contains(w) && (1..=MAX_SIDE).contains(h));
    let room = app.store().room_on(&id, q.pf.as_deref()).map_err(internal)?;
    let size = body.len();
    let url = app.mx.upload(body.to_vec(), &mime, &name).await.map_err(upstream)?;
    let content = crate::matrix::answering(content(&url, &mime, &name, caption, size, side), q.reply_to.as_deref());
    let event = app.mx.send(&room, "m.room.message", &content).await.map_err(upstream)?;
    let mut m = app.record_sent(&room, &event, &content)?;
    if room != id || q.pf.is_some() { m.pf = app.store().chat_id_of(&room).map_err(internal)?.1.or(m.pf) }
    Ok(Json(m))
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/chats/{id}/file", post(send)).layer(DefaultBodyLimit::max(MAX_FILE + 1024))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_types_are_cleaned() {
        assert_eq!(clean_name("C:\\Users\\me\\cat.jpg"), "cat.jpg");
        assert_eq!(clean_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_name(" .. "), "file");
        assert_eq!(clean_mime("image/JPEG; charset=x"), "image/jpeg");
        assert_eq!(clean_mime("text/html\r\nX: 1"), "application/octet-stream");
        assert_eq!(clean_mime(""), "application/octet-stream");
    }

    #[test]
    fn message_kind_follows_the_file_type() {
        let photo = content("mxc://a/b", "image/jpeg", "cat.jpg", "", 10, Some((4, 3)));
        assert_eq!(photo["msgtype"], "m.image");
        assert_eq!(photo["body"], "cat.jpg");
        assert_eq!(photo["info"]["w"], 4);
        let doc = content("mxc://a/b", "application/pdf", "a.pdf", "read this", 10, Some((4, 3)));
        assert_eq!(doc["msgtype"], "m.file");
        assert_eq!(doc["body"], "read this");
        assert_eq!(doc["filename"], "a.pdf");
        assert!(doc["info"].get("w").is_none());
        assert_eq!(content("mxc://a/b", "audio/mpeg", "a.mp3", "", 1, None)["msgtype"], "m.audio");
        assert_eq!(content("mxc://a/b", "video/mp4", "a.mp4", "", 1, None)["msgtype"], "m.video");
    }
}
