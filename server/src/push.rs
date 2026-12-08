//! Push notifications for when no Quipu app is open: Web Push (RFC 8030 with RFC 8291 encryption and
//! RFC 8292 VAPID). A browser or installed web app subscribes through its push service; the same
//! protocol serves UnifiedPush endpoints later. The push service only sees an encrypted blob.
//! Pushes follow Modes (only "Everyone" pushes) and mutes; an emergency (emergency.rs) pushes whatever they say.

use crate::App;
use crate::api::{Res, bad, internal};
use crate::model::Message;
use crate::store::{R, Store};
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use base64ct::{Base64UrlUnpadded, Encoding};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use web_push_native::WebPushBuilder;
use web_push_native::jwt_simple::algorithms::{ECDSAP256PublicKeyLike, ES256KeyPair};

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS push_subs(endpoint TEXT PRIMARY KEY, sub TEXT NOT NULL, added INTEGER NOT NULL);";

/// Messages older than this when they arrive (a catch-up after the server was down) are not pushed.
pub const FRESH_MS: i64 = 10 * 60 * 1000;
/// How long a push service keeps a message for a device that is offline.
const TTL: Duration = Duration::from_secs(6 * 3600);
const MAX_BODY: usize = 140;
const MAX_SUBS: i64 = 20;

fn http() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(15)).build().expect("HTTP client"))
}

/// Who runs this server, for push services that want to reach the sender (VAPID "sub").
fn contact() -> String {
    std::env::var("QUIPU_PUSH_CONTACT").ok().filter(|c| c.starts_with("mailto:") || c.starts_with("https://"))
        .unwrap_or_else(|| "mailto:quipu@localhost".into())
}

impl Store {
    /// The server's VAPID key pair, made on first use and kept.
    fn vapid(&self) -> R<ES256KeyPair> {
        if let Some(k) = self.get("vapid_key")?
            && let Some(kp) = Base64UrlUnpadded::decode_vec(&k).ok().and_then(|b| ES256KeyPair::from_bytes(&b).ok()) {
            return Ok(kp);
        }
        let kp = ES256KeyPair::generate();
        self.set("vapid_key", &Base64UrlUnpadded::encode_string(&kp.to_bytes()))?;
        Ok(kp)
    }
    fn add_sub(&self, endpoint: &str, sub: &str, now: i64) -> R<()> {
        self.0.execute("INSERT INTO push_subs(endpoint,sub,added) VALUES(?1,?2,?3) ON CONFLICT(endpoint) DO UPDATE SET sub=excluded.sub, added=excluded.added",
            params![endpoint, sub, now])?;
        // Keep the newest few: old browsers that never unsubscribed fall off.
        self.0.execute("DELETE FROM push_subs WHERE endpoint NOT IN (SELECT endpoint FROM push_subs ORDER BY added DESC LIMIT ?1)", [MAX_SUBS])?;
        Ok(())
    }
    fn drop_sub(&self, endpoint: &str) -> R<()> { self.0.execute("DELETE FROM push_subs WHERE endpoint=?1", [endpoint]).map(|_| ()) }
    fn subs(&self) -> R<Vec<(String, String)>> {
        self.0.prepare("SELECT endpoint, sub FROM push_subs")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
    }
    /// (name, group, muted) of a visible chat.
    fn room_brief(&self, room: &str) -> R<Option<(String, bool, bool)>> {
        self.0.query_row("SELECT name, grp, muted FROM rooms WHERE id=?1 AND hidden=0", [room], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()
    }
}

/// What the notification says, or None when this message should not push.
fn payload(app: &App, room: &str, m: &Message) -> Option<Value> {
    if m.me || m.sched || m.notice { return None }
    let store = app.store();
    let (name, group, muted) = store.room_brief(room).ok().flatten()?;
    let reach = store.get("modes").ok().flatten()
        .and_then(|s| serde_json::from_str::<crate::model::Modes>(&s).ok()).unwrap_or_default().reach;
    // A mode holds everyone back except the people the owner lets through (Settings > Emergencies).
    if muted || (reach != "all" && !store.passes_modes(room).unwrap_or(false)) { return None }
    let title = match (&m.who, group) { (Some(w), true) => format!("{w} · {name}"), _ => name };
    let mut body = if !m.t.is_empty() { m.t.clone() }
        else if let Some(p) = &m.poll { format!("Poll: {}", p.q) }
        else if m.media.is_some() { "Attachment".into() } else { "New message".into() };
    if body.chars().count() > MAX_BODY { body = body.chars().take(MAX_BODY - 1).collect::<String>() + "…" }
    Some(json!({ "chatId": room, "id": m.id, "title": title, "body": body }))
}

impl Store {
    /// The owner lets this chat reach them while a mode is on.
    fn passes_modes(&self, room: &str) -> R<bool> {
        self.0.query_row("SELECT dnd_pass FROM rooms WHERE id=?1", [room], |r| r.get(0))
    }
}

/// Hands notifications to the sender task, so the sync loop never waits on a push service.
pub struct Pusher { tx: tokio::sync::mpsc::UnboundedSender<String>, rx: std::sync::Mutex<Option<tokio::sync::mpsc::UnboundedReceiver<String>>> }

impl Default for Pusher {
    fn default() -> Self { let (tx, rx) = tokio::sync::mpsc::unbounded_channel(); Self { tx, rx: std::sync::Mutex::new(Some(rx)) } }
}

/// Pushes a new message from someone else to every subscribed device (in the background).
pub fn notify(app: &App, room: &str, m: &Message) {
    let Some(body) = payload(app, room, m) else { return };
    let _ = app.push.tx.send(body.to_string());
    let s = |k: &str| body[k].as_str().unwrap_or_default().to_string();
    app.emit(crate::model::Event::Notify { chat_id: room.into(), id: s("id"), title: s("title"), body: s("body") });
}

/// Pushes an emergency to every device and the Android service, ignoring Modes and mutes. `em: true` marks it.
pub fn notify_emergency(app: &App, chat_id: &str, id: &str, title: &str, body: &str) {
    let mut body = body.to_string();
    if body.chars().count() > MAX_BODY { body = body.chars().take(MAX_BODY - 1).collect::<String>() + "…" }
    let v = json!({ "chatId": chat_id, "id": id, "title": title, "body": body, "em": true });
    let _ = app.push.tx.send(v.to_string());
    app.emit(crate::model::Event::Notify { chat_id: chat_id.into(), id: id.into(), title: title.into(), body });
}

/// A reminder from Quipu itself (a remembered date). Not marked as an emergency.
pub fn notify_note(app: &App, chat_id: &str, id: &str, title: &str, body: &str) {
    let v = json!({ "chatId": chat_id, "id": id, "title": title, "body": body });
    let _ = app.push.tx.send(v.to_string());
    app.emit(crate::model::Event::Notify { chat_id: chat_id.into(), id: id.into(), title: title.into(), body: body.into() });
}

/// Sends queued notifications, one at a time.
pub async fn run(app: Arc<App>) {
    let Some(mut rx) = app.push.rx.lock().ok().and_then(|mut r| r.take()) else { return };
    while let Some(text) = rx.recv().await {
        if let Err(e) = send_all(&app, &text).await { tracing::warn!("push: {e}") }
    }
}

/// Sends to every device; returns how many took it. Expired subscriptions are removed.
async fn send_all(app: &App, text: &str) -> R<usize> {
    let (subs, kp) = { let s = app.store(); (s.subs()?, s.vapid()?) };
    let contact = contact();
    let mut sent = 0;
    for (endpoint, sub) in subs {
        match send_one(&kp, &contact, &sub, text).await {
            Ok(true) => sent += 1,
            Ok(false) => {}
            Err(Gone) => { tracing::info!("push subscription expired, removed"); let _ = app.store().drop_sub(&endpoint); }
        }
    }
    Ok(sent)
}

struct Gone;

async fn send_one(kp: &ES256KeyPair, contact: &str, sub: &str, text: &str) -> Result<bool, Gone> {
    let Ok(b) = serde_json::from_str::<WebPushBuilder>(sub) else { return Err(Gone) };
    let req = match b.with_valid_duration(TTL).with_vapid(kp, contact).build(text.as_bytes().to_vec()) {
        Ok(r) => r,
        Err(e) => { tracing::warn!("push: {e}"); return Ok(false) }
    };
    let (parts, body) = req.into_parts();
    let mut rb = http().post(parts.uri.to_string()).body(body).header("Urgency", "high");
    for (k, v) in &parts.headers { rb = rb.header(k.as_str(), v.as_bytes()); }
    match rb.send().await {
        Ok(r) if r.status().is_success() => Ok(true),
        Ok(r) if matches!(r.status().as_u16(), 404 | 410) => Err(Gone),
        Ok(r) => { tracing::warn!("push service answered {}", r.status()); Ok(false) }
        Err(e) => { tracing::warn!("push: {e}"); Ok(false) }
    }
}

/// GET /v1/push/key: the server's public key, for `pushManager.subscribe`.
async fn key(State(app): State<Arc<App>>) -> Res<Json<Value>> {
    let kp = app.store().vapid().map_err(internal)?;
    Ok(Json(json!({ "key": Base64UrlUnpadded::encode_string(&kp.public_key().public_key().to_bytes_uncompressed()) })))
}

#[derive(Deserialize)]
struct SubBody { subscription: Value }

/// POST /v1/push/subscribe {subscription}: the browser's PushSubscription (toJSON()).
async fn subscribe(State(app): State<Arc<App>>, Json(b): Json<SubBody>) -> Res<StatusCode> {
    let endpoint = b.subscription["endpoint"].as_str().unwrap_or_default().to_string();
    if !endpoint.starts_with("https://") || endpoint.len() > 2048 { return Err(bad("endpoint must be an https URL")) }
    let sub = b.subscription.to_string();
    serde_json::from_str::<WebPushBuilder>(&sub).map_err(|_| bad("not a push subscription"))?;
    app.store().add_sub(&endpoint, &sub, crate::when::now_ms()).map_err(internal)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct UnsubBody { endpoint: String }

/// POST /v1/push/unsubscribe {endpoint}
async fn unsubscribe(State(app): State<Arc<App>>, Json(b): Json<UnsubBody>) -> Res<StatusCode> {
    app.store().drop_sub(&b.endpoint).map_err(internal)?;
    Ok(StatusCode::NO_CONTENT)
}

/// POST /v1/push/test: one test notification to every subscribed device.
async fn test(State(app): State<Arc<App>>) -> Res<Json<Value>> {
    let text = json!({ "title": "Quipu", "body": "Notifications work, even with Quipu closed" }).to_string();
    Ok(Json(json!({ "devices": send_all(&app, &text).await.map_err(internal)? })))
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/push/key", get(key))
        .route("/v1/push/subscribe", post(subscribe))
        .route("/v1/push/unsubscribe", post(unsubscribe))
        .route("/v1/push/test", post(test))
}

#[cfg(test)]
mod tests {
    use crate::store::Store;

    #[test]
    fn keeps_one_key_and_newest_subscriptions() {
        let s = Store::open(":memory:").unwrap();
        assert_eq!(s.vapid().unwrap().to_bytes(), s.vapid().unwrap().to_bytes(), "the key is made once");
        for i in 0..25 { s.add_sub(&format!("https://p/{i}"), "{}", i).unwrap() }
        let subs = s.subs().unwrap();
        assert_eq!(subs.len(), 20);
        assert!(subs.iter().all(|(e, _)| e != "https://p/0"), "oldest ones drop off");
    }
}
