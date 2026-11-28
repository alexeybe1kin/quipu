//! The Matrix sync loop: long-polls /sync, keeps the store current and pushes live events.

use crate::matrix::{MxError, platform_of};
use crate::model::{Event, Message};
use crate::{App, when};
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;

const MAX_BACKOFF_S: u64 = 30;

/// Runs forever. Errors are logged and retried with backoff; an expired token logs in again.
pub async fn run(app: Arc<App>) {
    rename_bridged(&app).await;
    let mut since = app.store().get("sync_since").ok().flatten();
    let mut backoff = 1;
    loop {
        match app.mx.sync(since.as_deref()).await {
            Ok(v) => {
                backoff = 1;
                handle(&app, &v).await;
                if let Some(next) = v["next_batch"].as_str() {
                    since = Some(next.to_string());
                    if let Err(e) = app.store().set("sync_since", next) { tracing::warn!("saving sync position: {e}") }
                }
            }
            Err(MxError::Unauthorized) => {
                tracing::warn!("Matrix token expired, logging in again");
                if let Err(e) = app.login().await { tracing::error!("{e}"); sleep(&mut backoff).await }
            }
            Err(e) => { tracing::warn!("sync failed: {e}"); sleep(&mut backoff).await }
        }
    }
}

/// Names follow the rules in refresh_room; this brings rooms stored under older rules up to date.
async fn rename_bridged(app: &App) {
    let rooms: Vec<String> = app.store().chats().unwrap_or_default().into_iter().map(|c| c.id).collect();
    for room in rooms {
        if let Err(e) = refresh_room(app, &room, &[], &[]).await { tracing::warn!("renaming {room}: {e}") }
    }
}

async fn sleep(backoff: &mut u64) {
    tokio::time::sleep(Duration::from_secs(*backoff)).await;
    *backoff = (*backoff * 2).min(MAX_BACKOFF_S);
}

async fn handle(app: &App, v: &Value) {
    for room in v["rooms"]["invite"].as_object().into_iter().flatten().map(|(id, _)| id) {
        match app.mx.join(room).await {
            Ok(()) => tracing::info!("joined {room}"),
            Err(e) => tracing::warn!("joining {room}: {e}"),
        }
    }
    for (room, data) in v["rooms"]["join"].as_object().into_iter().flatten() {
        if let Err(e) = handle_room(app, room, data).await { tracing::warn!("room {room}: {e}") }
    }
}

fn events(data: &Value, section: &str) -> Vec<Value> {
    data[section]["events"].as_array().cloned().unwrap_or_default()
}

async fn handle_room(app: &App, room: &str, data: &Value) -> Result<(), String> {
    let (timeline, state) = (events(data, "timeline"), events(data, "state"));
    let changed = timeline.iter().chain(&state).any(|e| e["type"] == "m.room.name" || e["type"] == "m.room.member");
    let known = app.store().room_pf(room).map_err(|e| e.to_string())?.is_some();
    if !known || changed { refresh_room(app, room, &timeline, &state).await? }
    if !app.store().has_room(room).map_err(|e| e.to_string())? { return Ok(()) } // hidden by the owner
    let pf = app.store().room_pf(room).ok().flatten().filter(|p| p != "mx");

    // Typing first: a batch can hold both "typing" and the message it led to; the message must win.
    let ephemeral = events(data, "ephemeral");
    for e in ephemeral.iter().filter(|e| e["type"] == "m.typing") {
        let typing = e["content"]["user_ids"].as_array().into_iter().flatten().any(|u| u.as_str() != Some(app.mx.user.as_str()));
        app.emit(Event::Typing { chat_id: room.into(), typing });
    }
    let now = chrono::Local::now();
    for e in timeline.iter().filter(|e| e["type"] == "m.room.message") {
        let (Some(id), Some(body)) = (e["event_id"].as_str(), e["content"]["body"].as_str()) else { continue };
        let ts = e["origin_server_ts"].as_i64().unwrap_or_else(when::now_ms);
        let me = e["sender"].as_str() == Some(app.mx.user.as_str());
        if app.store().add_message(room, id, ts, me, body, false).map_err(|e| e.to_string())? {
            let message = Message { id: id.into(), at: when::label(ts, now), t: crate::model::shown_text(body), me, read: false, sched: false, pf: pf.clone() };
            app.emit(Event::Message { chat_id: room.into(), message });
        }
    }
    // Receipts last: they may point at messages stored just above.
    for e in ephemeral.iter().filter(|e| e["type"] == "m.receipt") { receipts(app, room, &e["content"]) }
    Ok(())
}

/// The mautrix bridge bots (`@whatsappbot:…`, `@metabot:…`, …).
fn is_bridge_bot(user: &str) -> bool {
    const BOTS: [&str; 6] = ["whatsappbot", "metabot", "instagrambot", "discordbot", "telegrambot", "tiktokbot"];
    let local = user.trim_start_matches('@').split(':').next().unwrap_or_default();
    BOTS.contains(&local)
}

/// Bridges mark contact names with the platform, like "Maya (WA)"; Quipu shows the platform as a badge.
fn strip_platform_suffix(name: &str) -> String {
    for s in [" (WA)", " (WhatsApp)", " (Instagram)", " (Discord)", " (Telegram)"] {
        if let Some(n) = name.strip_suffix(s) { return n.to_string() }
    }
    name.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tells_bridge_bots_and_names() {
        assert!(is_bridge_bot("@whatsappbot:home"));
        assert!(!is_bridge_bot("@whatsapp_4917:home"));
        assert_eq!(strip_platform_suffix("Maya (WA)"), "Maya");
        assert_eq!(strip_platform_suffix("Maya"), "Maya");
    }
}

/// `content` is `{ "$event": { "m.read": { "@user": {...} } } }`; only receipts from others count.
fn receipts(app: &App, room: &str, content: &Value) {
    for (event, kinds) in content.as_object().into_iter().flatten() {
        let by_other = kinds["m.read"].as_object().into_iter().flatten().any(|(u, _)| *u != app.mx.user);
        if !by_other { continue }
        match app.store().read_up_to(room, event) {
            Ok(ids) => ids.into_iter().for_each(|id| app.emit(Event::Read { chat_id: room.into(), message_id: id })),
            Err(e) => tracing::warn!("receipt: {e}"),
        }
    }
}

/// Names a room after its m.room.name, or else the other people in it, and finds its platform.
async fn refresh_room(app: &App, room: &str, timeline: &[Value], state: &[Value]) -> Result<(), String> {
    let all = app.mx.others(room).await.map_err(|e| e.to_string())?;
    let own = app.bridges.own_puppets().await;
    let (bots, people): (Vec<_>, Vec<_>) = all.into_iter().filter(|(id, n)| !own.contains(id) && !own.contains(&strip_platform_suffix(n))).partition(|(id, _)| is_bridge_bot(id));
    let explicit = state.iter().chain(timeline).filter(|e| e["type"] == "m.room.name")
        .filter_map(|e| e["content"]["name"].as_str()).last().map(str::to_string);
    let name = explicit
        .map(|n| strip_platform_suffix(&n))
        .or_else(|| (!people.is_empty()).then(|| people.iter().map(|(_, n)| strip_platform_suffix(n)).collect::<Vec<_>>().join(", ")))
        .unwrap_or_else(|| "Empty chat".into());
    let ids: Vec<String> = people.into_iter().map(|(id, _)| id).collect();
    // A room with only a bridge bot in it is the bridge's own (its command chat or its space), not a person.
    let bridge_room = ids.is_empty() && !bots.is_empty();
    let chat = {
        let store = app.store();
        store.upsert_room(room, &name, platform_of(&ids)).map_err(|e| e.to_string())?;
        if bridge_room { store.set_flag(room, crate::store::Setting::Hidden, 1).map_err(|e| e.to_string())?; }
        store.chat(room).ok().flatten()
    };
    if let Some(chat) = chat { app.emit(Event::Chat { chat }) }
    Ok(())
}
