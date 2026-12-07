//! Forwarding: a copy of a message the owner can see goes into another chat. Media is sent by its
//! Matrix address (mxc), so nothing is downloaded again; the target chat's bridge uploads it to that app.
//! The copy carries no reply link, edit or mentions of the original. Polls are not forwarded (votes
//! belong to the original).

use crate::App;
use crate::api::{Res, bad, internal, upstream};
use crate::model::Message;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::sync::Arc;

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/chats/{id}/forward", post(forward)) }

#[derive(Deserialize)]
struct Body { msg: String, pf: Option<String> }

/// `POST /v1/chats/{id}/forward {msg, pf?}`: sends a copy of message `msg` into chat `id`
/// (`pf` picks the app when the chat is a person on several apps).
async fn forward(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<Body>) -> Res<Json<Message>> {
    let gone = || (StatusCode::NOT_FOUND, "That message is gone".to_string());
    let (room, content) = {
        let store = app.store();
        if !store.has_room(&id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
        let (src, content) = store.current_content(&b.msg).map_err(internal)?.ok_or_else(gone)?;
        if !store.has_room(&src).map_err(internal)? { return Err(gone()) } // hidden or blocked chats stay out of reach
        (store.room_on(&id, b.pf.as_deref()).map_err(internal)?, content)
    };
    let (kind, copy) = copy_of(&content).ok_or_else(|| bad("Polls can't be forwarded"))?;
    let event = app.mx.send(&room, kind, &copy).await.map_err(upstream)?;
    let mut stored = copy;
    if kind == "m.sticker" { stored["_t"] = json!("m.sticker") }
    let mut m = app.record_sent(&room, &event, &stored)?;
    if room != id { m.pf = app.store().chat_id_of(&room).map_err(internal)?.1.or(m.pf) }
    Ok(Json(m))
}

/// The event type and content of a forwarded copy, or None for what can't be forwarded (polls).
pub(crate) fn copy_of(content: &Value) -> Option<(&'static str, Value)> {
    let src = content.as_object()?;
    if src.contains_key(crate::poll::START) { return None }
    let sticker = content["_t"] == "m.sticker";
    let mut out: Map<String, Value> = src.iter()
        .filter(|(k, _)| !k.starts_with('_') && !matches!(k.as_str(), "m.relates_to" | "m.new_content" | "m.mentions"))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    // An old-style reply carries the quoted message inside its formatted body.
    if let Some(Value::String(html)) = out.get_mut("formatted_body")
        && let Some(end) = html.find("</mx-reply>") { html.replace_range(..end + "</mx-reply>".len(), "") }
    out.insert("m.mentions".into(), json!({})); // nobody gets pinged by a copy
    Some((if sticker { "m.sticker" } else { "m.room.message" }, Value::Object(out)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_text_without_its_reply_link() {
        let c = json!({ "msgtype": "m.text", "body": "see you", "format": "org.matrix.custom.html",
            "formatted_body": "<mx-reply><blockquote>old</blockquote></mx-reply>see <b>you</b>",
            "m.relates_to": { "m.in_reply_to": { "event_id": "$a" } }, "m.mentions": { "user_ids": ["@x:h"] } });
        let (kind, out) = copy_of(&c).unwrap();
        assert_eq!(kind, "m.room.message");
        assert_eq!(out, json!({ "msgtype": "m.text", "body": "see you", "format": "org.matrix.custom.html",
            "formatted_body": "see <b>you</b>", "m.mentions": {} }));
    }

    #[test]
    fn keeps_media_and_stickers() {
        let photo = json!({ "msgtype": "m.image", "body": "a.jpg", "url": "mxc://h/p", "info": { "w": 10, "h": 10 } });
        assert_eq!(copy_of(&photo).unwrap().1["url"], "mxc://h/p");
        let (kind, out) = copy_of(&json!({ "_t": "m.sticker", "body": "smile", "url": "mxc://h/s" })).unwrap();
        assert_eq!(kind, "m.sticker");
        assert!(out.get("_t").is_none());
    }

    #[test]
    fn refuses_polls() {
        assert!(copy_of(&json!({ (crate::poll::START): { "question": {} }, "body": "q" })).is_none());
    }
}
