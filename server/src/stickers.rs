//! Saved stickers: a sticker someone sent, kept by the owner to send again. The sticker's Matrix
//! address (mxc) is kept, so sending it uploads nothing; the list lives on the server, so every
//! device has it.

use crate::App;
use crate::api::{Res, bad, internal, upstream};
use crate::model::Message;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;

const KEY: &str = "saved_stickers";
const MAX: usize = 300;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/stickers", get(list).post(save))
        .route("/v1/stickers/{id}", delete(remove))
        .route("/v1/chats/{id}/sticker", post(send))
}

/// What is kept: the sticker's own event content, under an id made from its address.
#[derive(Serialize, Deserialize, Clone)]
struct Kept { id: String, content: Value }

/// What the app gets: a signed picture path and the size.
#[derive(Serialize)]
struct Sticker { id: String, src: String, w: u64, h: u64 }

/// `mxc://server/abc` -> `server.abc`, or None when the address is not a plain mxc.
fn id_of(mxc: &str) -> Option<String> {
    let (server, media) = mxc.strip_prefix("mxc://")?.split_once('/')?;
    let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':'));
    (ok(server) && ok(media)).then(|| format!("{server}~{media}").replace(':', "="))
}

fn load(app: &App) -> Res<Vec<Kept>> {
    Ok(app.store().get(KEY).map_err(internal)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

fn store(app: &App, all: &[Kept]) -> Res<()> {
    app.store().set(KEY, &serde_json::to_string(all).map_err(internal)?).map_err(internal)
}

fn shown(app: &App, all: &[Kept]) -> Vec<Sticker> {
    all.iter().filter_map(|k| {
        let src = app.signer.path(k.content["url"].as_str()?, None)?;
        let side = |f: &str| k.content["info"][f].as_u64().unwrap_or(160);
        Some(Sticker { id: k.id.clone(), src, w: side("w"), h: side("h") })
    }).collect()
}

async fn list(State(app): State<Arc<App>>) -> Res<Json<Vec<Sticker>>> { Ok(Json(shown(&app, &load(&app)?))) }

#[derive(Deserialize)]
struct SaveBody { msg: String }

/// `POST /v1/stickers {msg}`: keeps the sticker of message `msg` (at the front; saving it twice keeps one).
async fn save(State(app): State<Arc<App>>, Json(b): Json<SaveBody>) -> Res<Json<Vec<Sticker>>> {
    let gone = || (StatusCode::NOT_FOUND, "That message is gone".to_string());
    let content = {
        let store = app.store();
        let (src, content) = store.current_content(&b.msg).map_err(internal)?.ok_or_else(gone)?;
        if !store.has_room(&src).map_err(internal)? { return Err(gone()) }
        content
    };
    if content["_t"] != "m.sticker" { return Err(bad("That message is not a sticker")) }
    let (_, copy) = crate::forward::copy_of(&content).ok_or_else(|| bad("That message is not a sticker"))?;
    let id = copy["url"].as_str().and_then(id_of).ok_or_else(|| bad("This sticker can't be saved"))?;
    let mut all = load(&app)?;
    all.retain(|k| k.id != id);
    if all.len() >= MAX { return Err(bad("You have 300 saved stickers. Remove one first")) }
    all.insert(0, Kept { id, content: copy });
    store(&app, &all)?;
    Ok(Json(shown(&app, &all)))
}

async fn remove(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<Json<Vec<Sticker>>> {
    let mut all = load(&app)?;
    all.retain(|k| k.id != id);
    store(&app, &all)?;
    Ok(Json(shown(&app, &all)))
}

#[derive(Deserialize)]
struct SendBody { id: String, pf: Option<String> }

/// `POST /v1/chats/{id}/sticker {id, pf?}`: sends a saved sticker into chat `id`.
async fn send(State(app): State<Arc<App>>, Path(chat): Path<String>, Json(b): Json<SendBody>) -> Res<Json<Message>> {
    let kept = load(&app)?.into_iter().find(|k| k.id == b.id).ok_or((StatusCode::NOT_FOUND, "That sticker is not saved any more".to_string()))?;
    let room = {
        let store = app.store();
        if !store.has_room(&chat).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
        store.room_on(&chat, b.pf.as_deref()).map_err(internal)?
    };
    let event = app.mx.send(&room, "m.sticker", &kept.content).await.map_err(upstream)?;
    let mut stored = kept.content;
    stored["_t"] = json!("m.sticker");
    let mut m = app.record_sent(&room, &event, &stored)?;
    if room != chat { m.pf = app.store().chat_id_of(&room).map_err(internal)?.1.or(m.pf) }
    Ok(Json(m))
}

#[cfg(test)]
mod tests {
    use super::id_of;

    #[test]
    fn id_comes_from_a_plain_mxc_only() {
        assert_eq!(id_of("mxc://home.example/abcDEF123").as_deref(), Some("home.example~abcDEF123"));
        assert_eq!(id_of("mxc://home:8448/a").as_deref(), Some("home=8448~a"));
        assert_eq!(id_of("https://x/y"), None);
        assert_eq!(id_of("mxc://home/a/b"), None);
        assert_eq!(id_of("mxc://home/"), None);
    }
}
