//! New groups, made on the app itself (WhatsApp or Instagram) through its bridge, with people the owner
//! already chats with there. The new room arrives through sync like any other chat.

use crate::App;
use crate::api::{Res, bad, internal};
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// WhatsApp's limit for a group name.
const MAX_NAME: usize = 100;
/// Instagram's limit (WhatsApp allows more, but nobody picks 250 people by hand).
const MAX_PEOPLE: usize = 250;

#[derive(Deserialize)]
struct NewGroup { pf: String, #[serde(default)] name: String, chats: Vec<String> }

#[derive(Serialize)]
struct Made { id: String }

/// POST /v1/groups with `{ pf, name, chats }`: `chats` are one-to-one chats on that app; their people join.
async fn create(State(app): State<Arc<App>>, Json(b): Json<NewGroup>) -> Res<Json<Made>> {
    let name = b.name.trim();
    if name.chars().count() > MAX_NAME { return Err(bad("A group name is up to 100 characters")) }
    let bridge = app.bridges.find(&b.pf).ok_or_else(|| bad("Connect this app first"))?;
    if b.pf == "wa" && name.is_empty() { return Err(bad("Give the group a name")) }
    let people = {
        let store = app.store();
        let mut people = Vec::new();
        for room in b.chats.iter().take(MAX_PEOPLE) {
            let Some(c) = store.chat(room, &app.signer).map_err(internal)? else { continue };
            if c.pf == b.pf && !c.group { if let Some(p) = c.peer { people.push(p) } }
        }
        people
    };
    let least = if b.pf == "ig" { 2 } else { 1 };
    if people.len() < least {
        return Err(bad(if least == 2 { "Pick at least 2 people for an Instagram group" } else { "Pick at least 1 person" }));
    }
    let id = app.bridges.create_group(bridge, name, &people).await.map_err(|e| (StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(Made { id }))
}

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/groups", post(create)) }
