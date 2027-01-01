//! The owner API the apps call (docs/server-api.md). Every route but /v1/events needs a device token.

use crate::bridges::{BridgeConf, BridgeStatus, LoginStep};
use crate::model::{Chat, Event, Message, Modes, ModesPatch};
use crate::store::{Setting, Trust};
use crate::{App, config, when};
use axum::extract::{Path, Request, State};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tower_http::cors::CorsLayer;

pub(crate) type Res<T> = Result<T, (StatusCode, String)>;

/// Longest message text accepted, in bytes.
const MAX_TEXT: usize = 32 * 1024;

pub(crate) fn internal<E: std::fmt::Display>(e: E) -> (StatusCode, String) {
    tracing::error!("{e}");
    (StatusCode::INTERNAL_SERVER_ERROR, "Server error".into())
}
pub(crate) fn upstream<E: std::fmt::Display>(e: E) -> (StatusCode, String) {
    tracing::warn!("Matrix: {e}");
    (StatusCode::BAD_GATEWAY, "The message server did not answer".into())
}
pub(crate) fn bad(msg: &str) -> (StatusCode, String) { (StatusCode::BAD_REQUEST, msg.into()) }

pub fn router(app: Arc<App>, cfg: &config::Config) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(cfg.origins.iter().filter_map(|o| HeaderValue::from_str(o).ok()).collect::<Vec<_>>())
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
    let owner = Router::new()
        .route("/v1/chats", get(list_chats))
        .route("/v1/chats/{id}", get(get_chat).patch(patch_chat))
        .route("/v1/chats/{id}/messages", post(send))
        .route("/v1/chats/{id}/scheduled", post(schedule))
        .route("/v1/chats/{id}/scheduled/{mid}", delete(unschedule))
        .route("/v1/chats/{id}/read", post(read))
        .route("/v1/modes", get(get_modes).patch(patch_modes))
        .route("/v1/chats/{id}/messages/{mid}/react", post(react))
        .route("/v1/chats/{id}/messages/{mid}/vote", post(vote))
        .route("/v1/bridges", get(bridges))
        .route("/v1/people/{user}/dm", get(dm))
        .merge(crate::people::routes()).merge(crate::start_chat::routes()).merge(crate::address_book::routes())
        .merge(crate::clips::owner_routes())
        .merge(crate::photos::routes())
        .merge(crate::receipts::routes())
        .merge(crate::push::routes())
        .merge(crate::lists::routes())
        .merge(crate::profile::routes())
        .merge(crate::groups::routes())
        .merge(crate::gifs::routes()).merge(crate::stickers::routes()).merge(crate::sticker_tags::routes()).merge(crate::translate::routes()).merge(crate::chat_tags::routes()).merge(crate::typing::routes()).merge(crate::speech::routes()).merge(crate::transcript::routes()).merge(crate::dates::routes()).merge(crate::lookup::routes())
        .merge(crate::files::routes())
        .merge(crate::voice::routes())
        .merge(crate::calls::routes())
        .merge(crate::poll::routes())
        .merge(crate::forward::routes()).merge(crate::scam::routes()).merge(crate::guard::routes())
        .merge(crate::ai::routes()).merge(crate::about::routes())
        .merge(crate::ai_model::routes())
        .merge(crate::keys::routes())
        .merge(crate::matches::routes())
        .merge(crate::streak::routes())
        .merge(crate::recap::routes())
        .merge(crate::saved::routes())
        .merge(crate::block::routes())
        .merge(crate::emergency::routes())
        .route("/v1/bridges/{pf}/login", post(login_start))
        .route("/v1/bridges/{pf}/login/{id}/wait", post(login_wait))
        .route("/v1/bridges/{pf}/login/{id}/cancel", post(login_cancel))
        .route("/v1/bridges/{pf}/login/{id}/submit", post(login_submit));
    // The MCP tools call these routes in this process, behind their own tokens (mcp.rs).
    let inner = owner.clone().route("/v1/media/{server}/{mid}", get(crate::media::get)).with_state(app.clone());
    let mcp = crate::mcp::routes(crate::mcp::Mcp::new(app.clone(), inner, cfg));
    let owner = owner.route_layer(middleware::from_fn_with_state(app.clone(), require_token));
    owner
        .route("/v1/events", get(crate::ws::events))
        .route("/v1/media/{server}/{mid}", get(crate::media::get))
        .merge(crate::clips::public_routes())
        .route("/health", get(|| async { "ok" }))
        .layer(cors)
        .with_state(app)
        .merge(mcp)
}

async fn require_token(State(app): State<Arc<App>>, req: Request, next: Next) -> Response {
    let given = req.headers().get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer "));
    match given {
        Some(t) if app.token_ok(t) => next.run(req).await,
        _ => (StatusCode::UNAUTHORIZED, "Missing or wrong device token").into_response(),
    }
}

impl App {
    pub fn token_ok(&self, t: &str) -> bool { self.tokens.iter().any(|k| config::same_secret(k, t)) }
}

/// The rooms behind a chat (several when a linked person is on more than one app).
fn rooms_of(app: &App, id: &str) -> Res<Vec<String>> {
    Ok(app.store().family(id, false).map_err(internal)?.into_iter().map(|(r, _)| r).collect())
}

/// The room a message lives in (in a merged chat it may not be the chat's own room).
pub(crate) fn msg_room(app: &App, chat: &str, mid: &str) -> Res<String> {
    let found = app.store().message(mid, &app.signer).map_err(internal)?;
    Ok(found.map(|(r, _)| r).filter(|r| rooms_of(app, chat).is_ok_and(|rs| rs.contains(r))).unwrap_or_else(|| chat.to_string()))
}

fn known(app: &App, id: &str) -> Res<()> {
    if app.store().has_room(id).map_err(internal)? { Ok(()) } else { Err((StatusCode::NOT_FOUND, "No such chat".into())) }
}

async fn list_chats(State(app): State<Arc<App>>) -> Res<Json<Vec<Chat>>> {
    app.store().chats(&app.signer).map(Json).map_err(internal)
}

async fn get_chat(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<Json<Chat>> {
    app.store().chat(&id, &app.signer).map_err(internal)?.map(Json).ok_or((StatusCode::NOT_FOUND, "No such chat".into()))
}

fn check_text(text: &str) -> Res<()> {
    if text.trim().is_empty() { return Err(bad("Empty message")) }
    if text.len() > MAX_TEXT { return Err(bad("Message too long")) }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendBody { text: String, reply_to: Option<String>, pf: Option<String> }

async fn send(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<SendBody>) -> Res<Json<Message>> {
    known(&app, &id)?;
    check_text(&b.text)?;
    // A person on several apps is one chat: `pf` picks the room (the app) the message goes through.
    let room = app.store().room_on(&id, b.pf.as_deref()).map_err(internal)?;
    let content = crate::matrix::text_content(&b.text, b.reply_to.as_deref());
    let event = app.mx.send(&room, "m.room.message", &content).await.map_err(upstream)?;
    let mut m = app.record_sent(&room, &event, &content)?;
    if room != id || b.pf.is_some() { m.pf = app.store().chat_id_of(&room).map_err(internal)?.1.or(m.pf) }
    Ok(Json(m))
}

impl App {
    /// Stores and announces a message we just sent, so every open app sees it at once.
    pub fn record_sent(&self, room: &str, event: &str, content: &serde_json::Value) -> Res<Message> {
        let store = self.store();
        store.add_sent(room, event, when::now_ms(), &self.mx.user, content).map_err(internal)?;
        let (_, m) = store.message(event, &self.signer).map_err(internal)?.ok_or_else(|| internal("sent message not stored"))?;
        drop(store);
        self.emit(Event::Message { chat_id: room.into(), message: m.clone() });
        Ok(m)
    }
}

#[derive(Deserialize)]
struct ReactBody { key: String }

/// Adds the owner's emoji under a message, or takes it back when it is already there.
async fn react(State(app): State<Arc<App>>, Path((id, mid)): Path<(String, String)>, Json(b): Json<ReactBody>) -> Res<StatusCode> {
    known(&app, &id)?;
    if b.key.is_empty() || b.key.len() > 64 { return Err(bad("Pick one emoji")) }
    let id = msg_room(&app, &id, &mid)?;
    let existing = app.store().own_reaction(&mid, &b.key).map_err(internal)?;
    match existing {
        Some(r) => app.mx.redact(&id, &r).await.map_err(upstream)?,
        None => {
            let c = serde_json::json!({ "m.relates_to": { "rel_type": "m.annotation", "event_id": mid, "key": b.key } });
            app.mx.send(&id, "m.reaction", &c).await.map_err(upstream)?;
        }
    }
    Ok(StatusCode::NO_CONTENT) // the change reaches the apps through sync
}

#[derive(Serialize)]
struct DmRef { chat: String }

/// Your one-to-one chat with someone (from their name in a group).
async fn dm(State(app): State<Arc<App>>, Path(user): Path<String>) -> Res<Json<DmRef>> {
    let chat = app.store().dm_with(&user).map_err(internal)?;
    chat.map(|chat| Json(DmRef { chat })).ok_or((StatusCode::NOT_FOUND, "You have no chat with them yet".into()))
}

#[derive(Deserialize)]
struct VoteBody { answers: Vec<String> }

/// The owner's vote on a poll (an empty list takes it back). It reaches the apps through sync.
async fn vote(State(app): State<Arc<App>>, Path((id, mid)): Path<(String, String)>, Json(b): Json<VoteBody>) -> Res<StatusCode> {
    known(&app, &id)?;
    if b.answers.len() > 12 || b.answers.iter().any(|a| a.is_empty() || a.len() > 128) { return Err(bad("Pick an answer")) }
    let id = msg_room(&app, &id, &mid)?;
    app.mx.send(&id, crate::poll::RESPONSE, &crate::poll::response(&mid, &b.answers)).await.map_err(upstream)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct ScheduleBody { text: String, at: String, typing: Option<crate::typing::Ask>, delay: Option<[u32; 2]> }

static SCHED_SEQ: AtomicU64 = AtomicU64::new(0);

async fn schedule(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<ScheduleBody>) -> Res<Json<Message>> {
    known(&app, &id)?;
    check_text(&b.text)?;
    let now = chrono::Local::now();
    // "when:reply" and the like wait for the other person, not for the clock (cond.rs).
    let wait = crate::cond::Trigger::parse(&b.at);
    if wait == Some(crate::cond::Trigger::Read) && !app.store().has_unread_sent(&id).map_err(internal)? {
        return Err(bad("They have read everything you sent. Send a message first"))
    }
    let due_ms = match wait {
        Some(t) => t.marker(),
        None => when::parse_due(&b.at, now).ok_or_else(|| bad("Pick a time in the future"))?.timestamp_millis(),
    };
    let label = wait.map_or_else(|| when::due_label(due_ms, now), |t| t.label().to_string());
    let sid = format!("sched-{}-{}", when::now_ms(), SCHED_SEQ.fetch_add(1, Ordering::Relaxed));
    let typing = b.typing.map(crate::typing::Ask::check).transpose()?;
    let delay = match (wait, b.delay) {
        (Some(_), Some(d)) => Some(crate::cond::check_delay(d).ok_or_else(|| bad("The wait can be up to an hour, shortest time first"))?),
        _ => None,
    };
    app.store().add_message(&id, &sid, due_ms, true, &b.text, true).map_err(internal)?;
    if let Some(ask) = typing { crate::typing::plan(&app, &sid, &id, due_ms, ask) }
    if let Some(d) = delay { crate::cond::set_delay(&app, &sid, d) }
    Ok(Json(Message { id: sid, at: label, t: b.text, me: true, sched: true, ..Default::default() }))
}

/// Cancels a scheduled message (Edit and Send now in the app cancel it first). 404 once it has gone out.
async fn unschedule(State(app): State<Arc<App>>, Path((id, mid)): Path<(String, String)>) -> Res<StatusCode> {
    known(&app, &id)?;
    let mut gone = false;
    for room in rooms_of(&app, &id)? { gone |= app.store().remove_scheduled(&room, &mid).map_err(internal)? }
    crate::typing::forget(&app, &mid).await;
    crate::cond::take_delay(&app, &mid);
    if gone { Ok(StatusCode::NO_CONTENT) } else { Err((StatusCode::NOT_FOUND, "That message has already been sent".into())) }
}

#[derive(Deserialize)]
struct ReadBody { receipt: bool }

async fn read(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<ReadBody>) -> Res<StatusCode> {
    known(&app, &id)?;
    for room in rooms_of(&app, &id)? {
        let newest = app.store().mark_room_read(&room).map_err(internal)?;
        app.store().note_seen_room(&room, when::now_ms(), b.receipt).map_err(internal)?;
        if let Some(event) = newest {
            app.mx.receipt(&room, &event, !b.receipt).await.map_err(upstream)?;
            if b.receipt { app.bridges.forward_receipt(&room, &event).await }
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatPatch { muted: Option<bool>, prio: Option<i64>, archived: Option<bool>,
    ai_off: Option<bool>, dnd_pass: Option<bool>, no_receipts: Option<bool>,
    /// "none" (clears it), "trusted" or "careful".
    trust: Option<String>, scam_hidden: Option<bool> }

async fn patch_chat(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<ChatPatch>) -> Res<StatusCode> {
    known(&app, &id)?;
    if b.prio.is_some_and(|p| !(0..=5).contains(&p)) { return Err(bad("Priority is 0 to 5")) }
    let trust = match b.trust.as_deref() {
        None => None,
        Some(t) => Some(Trust::parse(t).ok_or_else(|| bad("Trust is none, trusted or careful"))?),
    };
    for room in rooms_of(&app, &id)? {
        if let Some(t) = trust { app.store().set_trust(&room, t).map_err(internal)?; }
        if let Some(p) = b.prio { app.store().set_flag(&room, Setting::Prio, p).map_err(internal)?; }
        if let Some(m) = b.muted { app.store().set_flag(&room, Setting::Muted, m as i64).map_err(internal)?; }
        for (v, s) in [(b.ai_off, Setting::AiOff), (b.dnd_pass, Setting::DndPass), (b.no_receipts, Setting::NoReceipts),
            (b.scam_hidden, Setting::ScamHidden)] {
            if let Some(v) = v { app.store().set_flag(&room, s, v as i64).map_err(internal)?; }
        }
        if let Some(a) = b.archived { crate::archive::set(&app, &room, a).await.map_err(upstream)?; }
    }
    Ok(StatusCode::NO_CONTENT)
}

fn modes(app: &App) -> Res<Modes> {
    Ok(app.store().get("modes").map_err(internal)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

async fn get_modes(State(app): State<Arc<App>>) -> Res<Json<Modes>> { modes(&app).map(Json) }

async fn patch_modes(State(app): State<Arc<App>>, Json(p): Json<ModesPatch>) -> Res<Json<Modes>> {
    let next = modes(&app)?.apply(p).map_err(|e| bad(&e))?;
    app.store().set("modes", &serde_json::to_string(&next).map_err(internal)?).map_err(internal)?;
    Ok(Json(next))
}

async fn bridges(State(app): State<Arc<App>>) -> Json<Vec<BridgeStatus>> { Json(app.bridges.status().await) }

fn bridge<'a>(app: &'a App, pf: &str) -> Res<&'a BridgeConf> {
    app.bridges.find(pf).ok_or((StatusCode::NOT_FOUND, "That app isn't set up on your server".into()))
}
/// A bridge's own error text is shown to the owner (for example "finish on your phone").
fn login_err(e: String) -> (StatusCode, String) { tracing::warn!("login: {e}"); (StatusCode::BAD_GATEWAY, e) }

/// Start or wait: which flow to start, or which step is being waited on. An empty body means the usual one.
#[derive(Deserialize, Default)]
struct LoginPick { flow: Option<String>, step: Option<String> }

fn pick(body: &[u8]) -> Res<LoginPick> {
    if body.iter().all(u8::is_ascii_whitespace) { return Ok(LoginPick::default()) }
    serde_json::from_slice(body).map_err(|_| bad("That isn't a login request"))
}

async fn login_start(State(app): State<Arc<App>>, Path(pf): Path<String>, body: axum::body::Bytes) -> Res<Json<LoginStep>> {
    let b = bridge(&app, &pf)?;
    let p = pick(&body)?;
    app.bridges.start(b, p.flow.as_deref()).await.map(Json).map_err(login_err)
}
async fn login_wait(State(app): State<Arc<App>>, Path((pf, id)): Path<(String, String)>, body: axum::body::Bytes) -> Res<Json<LoginStep>> {
    let b = bridge(&app, &pf)?;
    let p = pick(&body)?;
    app.bridges.wait(b, &id, p.step.as_deref()).await.map(Json).map_err(login_err)
}

/// What the owner typed into a login form. Passed to the bridge as is; never logged.
#[derive(Deserialize)]
struct LoginAnswer { step: String, kind: String, values: std::collections::HashMap<String, String> }

async fn login_submit(State(app): State<Arc<App>>, Path((pf, id)): Path<(String, String)>, Json(a): Json<LoginAnswer>) -> Res<Json<LoginStep>> {
    let b = bridge(&app, &pf)?;
    let kind = match a.kind.as_str() {
        "input" => crate::bridges::Answer::Input,
        "cookies" => crate::bridges::Answer::Cookies,
        _ => return Err(bad("Unknown kind of answer")),
    };
    if a.values.len() > 32 || a.values.iter().any(|(k, v)| k.len() > 64 || v.len() > 8192) {
        return Err(bad("That answer is too long"));
    }
    app.bridges.submit(b, &id, &a.step, kind, &a.values).await.map(Json).map_err(login_err)
}
async fn login_cancel(State(app): State<Arc<App>>, Path((pf, id)): Path<(String, String)>) -> Res<StatusCode> {
    let b = bridge(&app, &pf)?;
    app.bridges.cancel(b, &id).await.map_err(login_err)?;
    Ok(StatusCode::NO_CONTENT)
}
