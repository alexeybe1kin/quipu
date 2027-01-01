//! The Matrix sync loop: long-polls /sync, keeps the store current and pushes live events.
//! Also loads each room's recent history once (after a new room appears or the cache is rebuilt).

use crate::matrix::{MxError, platform_of};
use crate::model::Event;
use crate::store::RoomInfo;
use crate::store_msgs::NewEvent;
use crate::{App, when};
use serde_json::Value;
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_BACKOFF_S: u64 = 30;
/// How many past events to load for a room the first time.
const BACKFILL: u32 = 120;
/// Handling one sync batch longer than this delays messages; it is logged.
const SLOW_BATCH: Duration = Duration::from_millis(300);

/// Rooms whose name, photo or members changed: refreshed in the background, so messages never wait
/// for it (a bridge renaming contacts sends a state change every second or so).
#[derive(Default)]
pub struct Refresher { rooms: Mutex<HashSet<String>>, pub(crate) wake: tokio::sync::Notify }

/// Changes that arrive together (a bridge sets a room up in a burst) are refreshed once.
const REFRESH_GATHER: Duration = Duration::from_millis(1500);

impl Refresher {
    fn ask(&self, room: &str) {
        self.rooms.lock().unwrap_or_else(|p| p.into_inner()).insert(room.to_string());
        self.wake.notify_one();
    }
    fn take(&self) -> Vec<String> { self.rooms.lock().unwrap_or_else(|p| p.into_inner()).drain().collect() }
}

async fn refresh_worker(app: Arc<App>) {
    loop {
        app.refresh.wake.notified().await;
        tokio::time::sleep(REFRESH_GATHER).await;
        for room in app.refresh.take() {
            if let Err(e) = refresh_room(&app, &room).await { tracing::warn!("refreshing {room}: {e}") }
        }
        backfill_new(&app).await;
    }
}

/// Runs forever. Errors are logged and retried with backoff; an expired token logs in again.
pub async fn run(app: Arc<App>) {
    catch_up(&app).await;
    tokio::spawn(refresh_worker(app.clone()));
    let mut since = app.store().get("sync_since").ok().flatten();
    let mut backoff = 1;
    loop {
        match app.mx.sync(since.as_deref()).await {
            Ok(v) => {
                backoff = 1;
                let started = std::time::Instant::now();
                handle(&app, &v, since.is_some()).await; // the first sync after a rebuild is history, not news
                let took = started.elapsed();
                if took > SLOW_BATCH { tracing::warn!("a sync batch took {} ms", took.as_millis()) }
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

/// At start: names, avatars and members follow the current rules, then missing history is loaded.
async fn catch_up(app: &App) {
    let rooms = app.store().rooms().unwrap_or_default();
    for room in rooms {
        if let Err(e) = refresh_room(app, &room).await { tracing::warn!("refreshing {room}: {e}") }
    }
    // Recent history of every room is read again in the background: it fills anything missed while away.
    if let Err(e) = app.store().rescan(None) { tracing::warn!("rescan: {e}") }
    app.refresh.wake.notify_one();
}

async fn backfill_new(app: &App) {
    let rooms = app.store().not_backfilled().unwrap_or_default();
    for room in rooms {
        match app.mx.history(&room, BACKFILL).await {
            Ok(events) => {
                for e in &events { ingest(app, &room, e, false) }
                let _ = app.store().set_backfilled(&room);
                let chat = app.store().chat(&room, &app.signer).ok().flatten();
                if let Some(chat) = chat { app.emit(Event::Chat { chat }) }
            }
            Err(e) => tracing::warn!("history of {room}: {e}"),
        }
    }
}

async fn sleep(backoff: &mut u64) {
    tokio::time::sleep(Duration::from_secs(*backoff)).await;
    *backoff = (*backoff * 2).min(MAX_BACKOFF_S);
}

async fn handle(app: &App, v: &Value, live: bool) {
    for room in v["rooms"]["invite"].as_object().into_iter().flatten().map(|(id, _)| id) {
        match app.mx.join(room).await {
            Ok(()) => tracing::info!("joined {room}"),
            Err(e) => tracing::warn!("joining {room}: {e}"),
        }
    }
    for (room, data) in v["rooms"]["join"].as_object().into_iter().flatten() {
        if let Err(e) = handle_room(app, room, data, live).await { tracing::warn!("room {room}: {e}") }
    }
}

fn events(data: &Value, section: &str) -> Vec<Value> {
    data[section]["events"].as_array().cloned().unwrap_or_default()
}

const ROOM_STATE: [&str; 3] = ["m.room.name", "m.room.member", "m.room.avatar"];

async fn handle_room(app: &App, room: &str, data: &Value, live: bool) -> Result<(), String> {
    let (timeline, state) = (events(data, "timeline"), events(data, "state"));
    let changed = timeline.iter().chain(&state).any(|e| ROOM_STATE.iter().any(|t| e["type"] == *t));
    let known = app.store().room_pf(room).map_err(|e| e.to_string())?.is_some();
    if !known {
        refresh_room(app, room).await?;
        app.refresh.wake.notify_one(); // its history loads in the background
    } else if changed { app.refresh.ask(room) }
    if !app.store().has_room(room).map_err(|e| e.to_string())? { return Ok(()) } // hidden by the owner

    // Typing first: a batch can hold both "typing" and the message it led to; the message must win.
    let ephemeral = events(data, "ephemeral");
    for e in ephemeral.iter().filter(|e| e["type"] == "m.typing") {
        let typing = e["content"]["user_ids"].as_array().into_iter().flatten().any(|u| u.as_str() != Some(app.mx.user.as_str()));
        app.emit(Event::Typing { chat_id: room.into(), typing });
        if typing && live { crate::cond::fire(app, room, crate::cond::Trigger::Typing) }
    }
    for e in events(data, "account_data").iter().filter(|e| e["type"] == "m.tag") { crate::archive::on_tags(app, room, &e["content"]) }
    for e in &timeline { ingest(app, room, e, live) }
    // A busy room: Matrix sent only the newest events of this batch, so read its recent history to fill the gap.
    if data["timeline"]["limited"] == true {
        if let Err(e) = app.store().rescan(Some(room)) { tracing::warn!("rescan {room}: {e}") }
        app.refresh.wake.notify_one();
    }
    // Receipts last: they may point at messages stored just above.
    for e in ephemeral.iter().filter(|e| e["type"] == "m.receipt") { receipts(app, room, &e["content"]) }
    Ok(())
}

/// Whether a Matrix user is the owner: their own account, or their account inside a bridge.
fn is_me(app: &App, own: &[String], sender: &str) -> bool { sender == app.mx.user || own.iter().any(|o| o == sender) }

/// A bridge copying old history from the platform sends it like new messages; older than this is history.
const NEWS_AGE_MS: i64 = 24 * 3600 * 1000;

/// Stores one timeline event (message, sticker, edit, reaction, deletion); when `live`, tells the apps.
pub(crate) fn ingest(app: &App, room: &str, e: &Value, live: bool) {
    let (Some(id), Some(sender)) = (e["event_id"].as_str(), e["sender"].as_str()) else { return };
    let content = &e["content"];
    let own = app.bridges.own_known();
    let me = is_me(app, &own, sender);
    let touched: Option<String> = {
        let store = app.store();
        match e["type"].as_str().unwrap_or_default() {
            "m.room.message" | "m.sticker" if content["m.relates_to"]["rel_type"] == "m.replace" => {
                let target = content["m.relates_to"]["event_id"].as_str().unwrap_or_default();
                store.edit(target, &content["m.new_content"]).ok().flatten().map(|_| target.to_string())
            }
            t @ ("m.room.message" | "m.sticker") => {
                let mut c = content.clone();
                if t == "m.sticker" { c["_t"] = "m.sticker".into() }
                let ts = e["origin_server_ts"].as_i64().unwrap_or_else(when::now_ms);
                let ev = NewEvent { room, id, ts, sender, me, content: &c };
                store.add_event(&ev, live && when::now_ms() - ts < NEWS_AGE_MS).ok().filter(|new| *new).map(|_| id.to_string())
            }
            t if t == crate::poll::START => {
                let mut c = content.clone();
                c["body"] = format!("Poll: {}", crate::poll::question(content).unwrap_or_default()).into();
                let ts = e["origin_server_ts"].as_i64().unwrap_or_else(when::now_ms);
                let ev = NewEvent { room, id, ts, sender, me, content: &c };
                store.add_event(&ev, live && when::now_ms() - ts < NEWS_AGE_MS).ok().filter(|new| *new).map(|_| id.to_string())
            }
            t if t == crate::poll::RESPONSE => {
                let Some(poll) = content["m.relates_to"]["event_id"].as_str() else { return };
                let ts = e["origin_server_ts"].as_i64().unwrap_or_else(when::now_ms);
                let answers = crate::poll::answers(content);
                store.add_vote(room, poll, sender, me, &answers, ts).ok().filter(|ch| *ch).map(|_| poll.to_string())
            }
            "m.reaction" => {
                let rel = &content["m.relates_to"];
                let (Some(target), Some(key)) = (rel["event_id"].as_str(), rel["key"].as_str()) else { return };
                store.add_reaction(id, room, target, key, sender, me).ok().filter(|new| *new).map(|_| target.to_string())
            }
            // The bridge's report on one of our messages (matrix.message_status_events in its config).
            "com.beeper.message_send_status" => {
                let target = content["m.relates_to"]["event_id"].as_str().unwrap_or_default();
                let delivered = content["delivered_to_users"].as_array().is_some_and(|u| !u.is_empty());
                let status = match content["status"].as_str() {
                    Some("SUCCESS") if delivered => 2,
                    Some("SUCCESS") => 1,
                    Some("FAIL") => -1,
                    _ => return,
                };
                // When it happened, for the message Info sheet.
                let at = e["origin_server_ts"].as_i64().unwrap_or_else(when::now_ms);
                if status > 0 { let _ = store.note(target, "", "sent", at); }
                for user in content["delivered_to_users"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                    let _ = store.note(target, user, "delivered", at);
                }
                store.set_status(target, status).ok().flatten().map(|_| target.to_string())
            }
            "m.room.redaction" => {
                let redacts = e["redacts"].as_str().or_else(|| content["redacts"].as_str()).unwrap_or_default();
                store.redact(redacts).ok().flatten().map(|(_, m)| m)
            }
            _ => None,
        }
    };
    if e["unsigned"]["redacted_because"].is_object() { let _ = app.store().redact(id); }
    if !live { return }
    let Some(target) = touched else { return };
    let found = app.store().message(&target, &app.signer).ok().flatten();
    let Some((r, message)) = found else { return };
    // A message that just arrived (not an edit, reaction or report on an older one) also goes to closed apps.
    let fresh = e["origin_server_ts"].as_i64().is_some_and(|ts| when::now_ms() - ts < crate::push::FRESH_MS);
    if target == id && !me && fresh { crate::push::notify(app, &r, &message); crate::cond::fire(app, room, crate::cond::Trigger::Reply) }
    if message.media.as_ref().is_some_and(|m| matches!(m.kind, "voice" | "audio")) { crate::listen::wake() }
    app.emit(Event::Message { chat_id: r, message })
}

/// The mautrix bridge bots (`@whatsappbot:…`, `@metabot:…`, …).
fn is_bridge_bot(user: &str) -> bool {
    const BOTS: [&str; 5] = ["whatsappbot", "metabot", "instagrambot", "telegrambot", "tiktokbot"];
    let local = user.trim_start_matches('@').split(':').next().unwrap_or_default();
    BOTS.contains(&local)
}

/// Bridges mark contact names with the platform, like "Maya (WA)"; Quipu shows the platform as a badge.
pub fn strip_platform_suffix(name: &str) -> String {
    for s in [" (WA)", " (WhatsApp)", " (Instagram)", " (Telegram)"] {
        if let Some(n) = name.strip_suffix(s) { return n.to_string() }
    }
    name.to_string()
}

/// `content` is `{ "$event": { "m.read": { "@user": {...} } } }`; only receipts from others count.
fn receipts(app: &App, room: &str, content: &Value) {
    let own = app.bridges.own_known();
    for (event, kinds) in content.as_object().into_iter().flatten() {
        // Who read when, for the message Info sheet (the owner's own receipts date the others' messages).
        for key in ["m.read", "m.read.private"] {
            for (user, r) in kinds[key].as_object().into_iter().flatten() {
                let at = r["ts"].as_i64().unwrap_or_else(when::now_ms);
                let mine = !is_me(app, &own, user);
                if let Err(e) = app.store().note_read_up_to(room, event, user, at, mine) { tracing::warn!("receipt time: {e}") }
            }
        }
        let by_other = kinds["m.read"].as_object().into_iter().flatten().any(|(u, _)| !is_me(app, &own, u));
        if !by_other { continue }
        crate::cond::fire(app, room, crate::cond::Trigger::Read);
        let ids = app.store().read_up_to(room, event);
        match ids {
            Ok(ids) => ids.into_iter().for_each(|id| app.emit(Event::Read { chat_id: room.into(), message_id: id })),
            Err(e) => tracing::warn!("receipt: {e}"),
        }
    }
}

/// Reads a room's state: its name, avatar and members, whether it is a group, and which member is the
/// owner's own bridged account. Names come from m.room.name, or else the other people in it.
pub(crate) async fn refresh_room(app: &App, room: &str) -> Result<(), String> {
    let state = app.mx.state(room).await.map_err(|e| e.to_string())?;
    let own = app.bridges.own_puppets().await;
    let mut members = Vec::new();
    let (mut name, mut photo, mut group) = (None, None, false);
    for e in &state {
        let c = &e["content"];
        match e["type"].as_str().unwrap_or_default() {
            "m.room.name" => name = c["name"].as_str().filter(|n| !n.is_empty()).map(strip_platform_suffix),
            "m.room.avatar" => photo = c["url"].as_str().map(str::to_string),
            "m.bridge" | "uk.half-shot.bridge" => group |= c["channel"]["id"].as_str().is_some_and(|id| id.ends_with("@g.us")),
            "m.room.member" if c["membership"] == "join" => {
                let Some(user) = e["state_key"].as_str().filter(|u| *u != app.mx.user) else { continue };
                let photo = c["avatar_url"].as_str().filter(|p| !p.is_empty()).map(str::to_string);
                members.push((user.to_string(), strip_platform_suffix(c["displayname"].as_str().unwrap_or(user)), photo));
            }
            _ => {}
        }
    }
    // The owner's bridged account sits in every bridged room; learn its id by its name (WhatsApp may use a "lid" id).
    for (user, n, _) in &members {
        if own.iter().any(|o| o == user || strip_platform_suffix(o) == *n) { app.bridges.add_own(user) }
    }
    let own = app.bridges.own_known();
    let (bots, people): (Vec<_>, Vec<_>) = members.iter().filter(|(u, _, _)| !own.contains(u)).partition(|(u, _, _)| is_bridge_bot(u));
    let ids: Vec<String> = members.iter().filter(|(u, _, _)| !is_bridge_bot(u)).map(|(u, _, _)| u.clone()).collect();
    let name = name
        .or_else(|| (!people.is_empty()).then(|| people.iter().map(|(_, n, _)| n.as_str()).collect::<Vec<_>>().join(", ")))
        .unwrap_or_else(|| "Empty chat".into());
    // A room with only a bridge bot in it is the bridge's own (its command chat or its space), not a person.
    let bridge_room = people.is_empty() && !bots.is_empty();
    let group = group || people.len() > 1;
    let chat = {
        let store = app.store();
        let peer = (!group && people.len() == 1).then(|| people[0].0.as_str());
        let info = RoomInfo { name: &name, pf: platform_of(&ids), photo: photo.as_deref(), group, peer };
        store.upsert_room(room, &info).map_err(|e| e.to_string())?;
        store.set_members(room, &members).map_err(|e| e.to_string())?;
        if bridge_room { store.set_flag(room, crate::store::Setting::Hidden, 1).map_err(|e| e.to_string())?; }
        store.chat(room, &app.signer).ok().flatten()
    };
    if let Some(chat) = chat { app.emit(Event::Chat { chat }) }
    Ok(())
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
