//! Talking to a contact on an app they had no chat on: opens the one-to-one chat with one of their accounts
//! there and puts that account on their contact card. Opening a chat sends nothing to the other person.

use crate::App;
use crate::api::{Res, bad, internal, upstream};
use crate::block::app_name;
use crate::matrix::platform_of;
use crate::model::Chat;
use crate::people::check_user;
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use std::sync::Arc;

impl Store {
    /// Whether the owner hid or blocked their one-to-one chat with this account.
    fn dm_hidden(&self, user: &str) -> R<bool> {
        self.0.query_row("SELECT EXISTS(SELECT 1 FROM rooms WHERE peer=?1 AND grp=0 AND hidden=1)", [user], |r| r.get(0))
    }

    /// A new room can sync before the other person has joined it. It then looks like the bridge's own room and
    /// is hidden (sync.rs); this shows it again. A chat the owner hid has a known person, so it stays hidden.
    fn show_new_room(&self, room: &str) -> R<()> {
        self.0.execute("UPDATE rooms SET hidden=0 WHERE id=?1 AND peer IS NULL", [room]).map(|_| ())
    }
}

#[derive(Deserialize)]
struct StartBody { other: String }

/// POST /v1/people/{user}/chat `{other}`: the chat with `other`, made on its app when there is none yet. `other`
/// then belongs to `user`'s person. Nothing is linked when the chat can't be opened.
async fn start(State(app): State<Arc<App>>, Path(user): Path<String>, Json(b): Json<StartBody>) -> Res<Json<Chat>> {
    check_user(&user)?;
    check_user(&b.other)?;
    let had = app.store().dm_with(&b.other).map_err(internal)?;
    let room = match had { Some(room) => room, None => open(&app, &b.other).await? };
    let chat = app.store().chat(&room, &app.signer).map_err(internal)?
        .ok_or_else(|| (StatusCode::BAD_GATEWAY, "The chat was made but hasn't arrived yet. Try again in a moment".to_string()))?;
    // The app may know the person in the room by another id than the one looked up (WhatsApp has two per person).
    let account = chat.peer.clone().unwrap_or(b.other);
    app.store().link(&user, &account).map_err(internal)?;
    Ok(Json(chat))
}

/// Has the bridge make the chat, joins it, and stores it right away instead of waiting for sync.
async fn open(app: &App, other: &str) -> Res<String> {
    if app.store().dm_hidden(other).map_err(internal)? { return Err(bad("You hid or blocked this account in Quipu")) }
    let pf = platform_of(&[other.to_string()]);
    let bridge = app.bridges.find(pf).ok_or_else(|| bad(&format!("{} is not connected here yet", app_name(pf))))?;
    let room = app.bridges.create_dm(bridge, other).await.map_err(|e| {
        tracing::warn!("{pf} create_dm: {e}");
        (StatusCode::BAD_GATEWAY, format!("{} didn't open the chat. Try again, or write to them once in the app itself", app_name(pf)))
    })?;
    app.mx.join(&room).await.map_err(upstream)?;
    app.store().show_new_room(&room).map_err(internal)?;
    crate::sync::refresh_room(app, &room).await.map_err(upstream)?;
    app.refresh.wake.notify_one(); // older messages, if the app has any, load in the background
    Ok(room)
}

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/people/{user}/chat", post(start)) }

#[cfg(test)]
mod tests {
    use crate::store::{RoomInfo, Setting, Store};

    #[test]
    fn a_new_room_shows_again_but_a_hidden_person_does_not() {
        let s = Store::open(":memory:").unwrap();
        for (room, peer) in [("!early", None), ("!hid", Some("@instagram_2:h"))] {
            s.upsert_room(room, &RoomInfo { name: room, pf: "ig", photo: None, group: false, peer }).unwrap();
            s.set_flag(room, Setting::Hidden, 1).unwrap();
            s.show_new_room(room).unwrap();
        }
        assert!(s.has_room("!early").unwrap());
        assert!(!s.has_room("!hid").unwrap());
        assert!(s.dm_hidden("@instagram_2:h").unwrap() && !s.dm_hidden("@instagram_3:h").unwrap());
    }
}
