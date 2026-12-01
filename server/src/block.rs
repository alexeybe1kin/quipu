//! Hide and block. Hide is Quipu's own (Matrix ignore list, the chat leaves the inbox). A real block goes to
//! the app: the mautrix bridges block when a `com.beeper.block_user` event lands in the one-to-one room, and
//! say it worked by setting `com.beeper.user_blocked` in the room's bridge info. Quipu waits for that before
//! it tells the owner, so "blocked" is never claimed on the app's behalf.

use crate::api::{Res, bad, internal};
use crate::model::BlockScope;
use crate::store::Setting;
use crate::App;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

/// Apps whose bridge can block someone (WhatsApp, Instagram).
const BLOCKABLE: [&str; 2] = ["wa", "ig"];
/// How long the app gets to confirm, and how often Quipu looks.
const CONFIRM_TRIES: u32 = 12;
const CONFIRM_EVERY: Duration = Duration::from_millis(500);

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/chats/{id}/block", post(block))
        .route("/v1/chats/{id}/unblock", post(unblock))
}

fn app_name(pf: &str) -> &'static str {
    match pf { "wa" => "WhatsApp", "ig" => "Instagram", "tg" => "Telegram", "dc" => "Discord", "tt" => "TikTok", "mx" => "Matrix", _ => "this app" }
}

async fn block(State(app): State<Arc<App>>, Path(id): Path<String>, Json(scope): Json<BlockScope>) -> Res<StatusCode> {
    match scope {
        BlockScope::Hide => hide(&app, &id).await,
        BlockScope::Platform { pf } => set_blocked(&app, &id, Some(&pf), true).await,
        BlockScope::Everywhere => set_blocked(&app, &id, None, true).await,
    }
}

#[derive(Deserialize)]
struct UnblockBody { pf: Option<String> }

/// Takes a block back (on one app, or every app it was on) and puts the chat back in the inbox.
async fn unblock(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<UnblockBody>) -> Res<StatusCode> {
    set_blocked(&app, &id, b.pf.as_deref(), false).await
}

async fn hide(app: &App, id: &str) -> Res<StatusCode> {
    if !app.store().has_room(id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    let fam = app.store().family(id, false).map_err(internal)?;
    for (room, _) in &fam {
        let users: Vec<String> = app.mx.others(room).await.map_err(upstream)?.into_iter().map(|(u, _)| u).collect();
        app.mx.ignore(&users).await.map_err(upstream)?;
        app.store().set_flag(room, Setting::Hidden, 1).map_err(internal)?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Blocks (or unblocks) the person on `pf`, or on every app Quipu can block them on.
async fn set_blocked(app: &App, id: &str, pf: Option<&str>, on: bool) -> Res<StatusCode> {
    let fam = app.store().family(id, !on).map_err(internal)?; // an unblock also finds the rooms it hid
    if fam.is_empty() { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    if app.store().is_group(id).map_err(internal)? { return Err(bad("You can block a person, not a group")) }
    let targets = targets(&fam, pf)
        .map_err(|m| bad(&if on { m } else { m.replace("can't block", "can't unblock").replace("Block them", "Unblock them") }))?;
    for (room, p) in &targets {
        app.mx.send(room, "com.beeper.block_user", &json!({ "block": on })).await.map_err(upstream)?;
        if !confirmed(app, room, on).await {
            let verb = if on { "block" } else { "unblock" };
            return Err((StatusCode::BAD_GATEWAY, format!("{} didn't confirm the {verb}. Try again, or do it in the app", app_name(p))));
        }
        app.store().set_flag(room, Setting::Hidden, on as i64).map_err(internal)?;
    }
    if !on {
        let chat = app.store().chat(id, &app.signer).ok().flatten();
        if let Some(chat) = chat { app.emit(crate::model::Event::Chat { chat }) }
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The rooms to block in: the one on `pf`, or every room on an app that can block. An honest refusal otherwise.
fn targets(fam: &[(String, String)], pf: Option<&str>) -> Result<Vec<(String, String)>, String> {
    let pick: Vec<(String, String)> = fam.iter().filter(|(_, p)| pf.is_none_or(|x| x == p)).cloned().collect();
    if let Some(p) = pf {
        if pick.is_empty() { return Err(format!("You have no chat with them on {}", app_name(p))) }
        if !BLOCKABLE.contains(&p) { return Err(format!("Quipu can't block on {} yet. Block them in the app itself", app_name(p))) }
    }
    let can: Vec<(String, String)> = pick.into_iter().filter(|(_, p)| BLOCKABLE.contains(&p.as_str())).collect();
    if can.is_empty() { return Err("Quipu can't block on these apps yet. Block them in the app itself".into()) }
    Ok(can)
}

/// Waits for the bridge to report the block state in the room's bridge info.
async fn confirmed(app: &App, room: &str, on: bool) -> bool {
    for _ in 0..CONFIRM_TRIES {
        tokio::time::sleep(CONFIRM_EVERY).await;
        match app.mx.state(room).await {
            Ok(state) if blocked_in(&state) == Some(on) => return true,
            Ok(_) => {}
            Err(e) => tracing::warn!("bridge info of {room}: {e}"),
        }
    }
    false
}

/// `com.beeper.user_blocked` from the room's bridge info (`m.bridge` or its older name); missing means not blocked.
fn blocked_in(state: &[Value]) -> Option<bool> {
    state.iter().find(|e| e["type"] == "m.bridge" || e["type"] == "uk.half-shot.bridge")
        .map(|e| e["content"]["channel"]["com.beeper.user_blocked"].as_bool().unwrap_or(false))
}

fn upstream<E: std::fmt::Display>(e: E) -> (StatusCode, String) {
    tracing::warn!("Matrix: {e}");
    (StatusCode::BAD_GATEWAY, "The message server did not answer".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fam() -> Vec<(String, String)> { vec![("!wa".into(), "wa".into()), ("!tg".into(), "tg".into()), ("!ig".into(), "ig".into())] }

    #[test]
    fn picks_rooms_by_app_and_refuses_honestly() {
        assert_eq!(targets(&fam(), Some("ig")).unwrap(), vec![("!ig".to_string(), "ig".to_string())]);
        assert_eq!(targets(&fam(), None).unwrap().len(), 2); // Telegram can't block yet, so it is left out
        assert!(targets(&fam(), Some("tg")).unwrap_err().contains("can't block on Telegram"));
        assert!(targets(&fam(), Some("dc")).unwrap_err().contains("no chat with them on Discord"));
        assert!(targets(&[("!tg".into(), "tg".into())], None).is_err());
    }

    #[test]
    fn reads_the_block_from_bridge_info() {
        let info = |b: Option<bool>| json!([{ "type": "m.room.name", "content": {} },
            { "type": "m.bridge", "content": { "channel": b.map_or(json!({ "id": "1" }), |b| json!({ "com.beeper.user_blocked": b })) } }]);
        assert_eq!(blocked_in(info(Some(true)).as_array().unwrap()), Some(true));
        assert_eq!(blocked_in(info(None).as_array().unwrap()), Some(false));
        assert_eq!(blocked_in(&[]), None);
    }
}
