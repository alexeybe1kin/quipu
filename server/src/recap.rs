//! Home's daily recap: what happened in the owner's chats in the last 24 hours, one line per chat, written by the
//! model chosen in Settings > AI from the same messages Ask AI may read (chats with AI off are left out).
//! It is made when Home asks and the last one is over three hours old, or when the owner taps Refresh; one at a
//! time. Also keeps what the owner closed on Home (`home_closed`: the recap, or a waiting chat up to a message
//! time), so a card comes back only when there is something new.

use crate::App;
use crate::api::{Res, internal};
use crate::store::Store;
use axum::extract::State;
use axum::routing::{get, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

const KEY: &str = "recap";
const CLOSED: &str = "home_closed";
const HOUR_MS: i64 = 3_600_000;
const STALE_MS: i64 = 3 * HOUR_MS;
const WINDOW_MS: i64 = 24 * HOUR_MS;
const MAX_ITEMS: usize = 12;
static WORKING: AtomicBool = AtomicBool::new(false);

const SYSTEM: &str = "You write a short daily recap of the owner's messages for the home screen of their messaging \
app. Read the messages and answer only with JSON: {\"summary\": \"one or two plain sentences on the day\", \"items\": \
[{\"chat\": \"the chat name exactly as written after ##\", \"line\": \"what happened there, one short sentence\", \
\"reply\": true if that person asked or is waiting for something from the owner, else false}]}. At most 12 items, \
the most important first: people waiting for the owner, plans, questions, news; skip chats where nothing \
meaningful happened (stickers, ok, thanks). Messages signed \"Me\" are the owner's: call them \"you\". `reply` is false when the \
owner already answered. The name before the colon wrote the message; [forwarded] text is not the sender's own. Write in English, whatever language the messages are in. Never invent \
anything that is not in the messages.";

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Item {
    pub chat: String,
    pub name: String,
    pub line: String,
    #[serde(default)]
    pub reply: bool,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Recap {
    pub at: i64,
    pub summary: String,
    pub items: Vec<Item>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View {
    recap: Option<Recap>,
    working: bool,
    /// "noai" when no model is set up in Settings > AI; the last failure's text otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    closed: HashMap<String, i64>,
}

impl Store {
    /// Visible chats with a message since `since`: (id, name), newest first (the recap names chats).
    fn recap_rooms(&self, since: i64) -> crate::store::R<Vec<(String, String)>> {
        self.0.prepare("SELECT r.id, r.name FROM rooms r WHERE r.hidden=0 AND EXISTS (SELECT 1 FROM messages m \
            WHERE m.room=r.id AND m.ts>=?1 AND m.deleted=0) ORDER BY r.last_ts DESC")?
            .query_map([since], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
    }
}

fn saved(store: &Store) -> Option<Recap> { store.get(KEY).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()) }
fn closed(store: &Store) -> HashMap<String, i64> {
    store.get(CLOSED).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// The chat the model means: its exact name, else the only one that is the same without emoji, signs and capitals
/// (small models leave those out).
fn chat_named<'a>(name: &str, rooms: &'a [(String, String)]) -> Option<&'a (String, String)> {
    let plain = |s: &str| s.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    let want = plain(name);
    rooms.iter().find(|(_, n)| n.trim() == name).or_else(|| {
        let mut like = rooms.iter().filter(|(_, n)| !want.is_empty() && plain(n) == want);
        like.next().filter(|_| like.next().is_none())
    })
}

/// The model's answer as recap items, each tied to a chat by its exact name (unknown names are dropped).
pub fn parse(text: &str, rooms: &[(String, String)], at: i64) -> Option<Recap> {
    let v: Value = serde_json::from_str(crate::emergency::first_object(text)?).ok()?;
    let summary = v["summary"].as_str().unwrap_or("").trim().to_string();
    let mut items = Vec::new();
    for it in v["items"].as_array().into_iter().flatten() {
        let name = it["chat"].as_str().unwrap_or("").trim();
        let line = it["line"].as_str().unwrap_or("").trim();
        let Some((id, real)) = chat_named(name, rooms) else { continue };
        if line.is_empty() || items.iter().any(|i: &Item| &i.chat == id) { continue }
        items.push(Item { chat: id.clone(), name: real.clone(), line: line.to_string(), reply: it["reply"].as_bool().unwrap_or(false) });
        if items.len() == MAX_ITEMS { break }
    }
    if summary.is_empty() && items.is_empty() { return None }
    Some(Recap { at, summary, items })
}

async fn make(app: Arc<App>) {
    let conf = crate::ai_model::load(&app); // before taking the store: load locks it, and the lock is not re-entrant
    let now = crate::when::now_ms();
    let since = now - WINDOW_MS;
    let owner = crate::ai_names::owner(&app);
    let prep = {
        let store = app.store();
        crate::ai_context::recent(&store, &conf, since).and_then(|m| {
            let names = crate::ai_context::room_names(&store)?;
            let rooms = store.recap_rooms(since)?.into_iter().filter_map(|(id, _)| names.get(&id).map(|n| (id, n.clone()))).collect::<Vec<_>>();
            let clock = store.owner_clock(None, now)?;
            Ok((format!("{owner}\nNow it is {}.\n\n{m}", clock.stamp(now)), rooms))
        })
    };
    let result = match prep {
        Err(e) => Err(e.to_string()),
        Ok((_, rooms)) if rooms.is_empty() => Ok(Recap { at: now, summary: "No messages in the last 24 hours.".into(), items: vec![] }),
        Ok((msgs, rooms)) => crate::emergency::ask_model(&conf, SYSTEM, &msgs).await
            .and_then(|t| parse(&t, &rooms, now).ok_or_else(|| "The AI's recap could not be read".to_string())),
    };
    {
        let store = app.store();
        match result {
            Ok(r) => { let _ = store.set(KEY, &serde_json::to_string(&r).unwrap_or_default()); let _ = store.set("recap_error", ""); }
            Err(e) => { tracing::warn!("daily recap failed: {e}"); let _ = store.set("recap_error", &e.chars().take(200).collect::<String>()); }
        }
    }
    WORKING.store(false, Ordering::SeqCst);
}

fn start(app: &Arc<App>) {
    if WORKING.swap(true, Ordering::SeqCst) { return }
    tokio::spawn(make(app.clone()));
}

fn view(app: &Arc<App>, ready: bool) -> View {
    let store = app.store();
    let err = store.get("recap_error").ok().flatten().filter(|e| !e.is_empty());
    View { recap: saved(&store), working: WORKING.load(Ordering::SeqCst), error: if ready { err } else { Some("noai".into()) },
        closed: closed(&store) }
}

/// GET /v1/recap: the last recap, what was closed on Home, and whether a new recap is being made (one starts when
/// the last is over three hours old and a model is set up).
async fn get_recap(State(app): State<Arc<App>>) -> Res<Json<View>> {
    let ready = crate::ai_model::load(&app).ready();
    let at = saved(&app.store()).map(|r| r.at).unwrap_or(0);
    if ready && crate::when::now_ms() - at > STALE_MS { start(&app) }
    Ok(Json(view(&app, ready)))
}

/// POST /v1/recap: make a new recap now.
async fn refresh(State(app): State<Arc<App>>) -> Res<Json<View>> {
    let ready = crate::ai_model::load(&app).ready();
    if ready { start(&app) }
    Ok(Json(view(&app, ready)))
}

#[derive(Deserialize)]
struct Close { key: String, until: i64 }

/// PUT /v1/home/closed `{key, until}`: hide a Home card ("recap", or "wait:<chat>") until something newer than
/// `until` (ms); `until` 0 shows it again.
async fn close(State(app): State<Arc<App>>, Json(b): Json<Close>) -> Res<Json<HashMap<String, i64>>> {
    let store = app.store();
    let mut m = closed(&store);
    if b.until <= 0 { m.remove(&b.key); } else { m.insert(b.key.chars().take(200).collect(), b.until); }
    store.set(CLOSED, &serde_json::to_string(&m).map_err(internal)?).map_err(internal)?;
    Ok(Json(m))
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/recap", get(get_recap).post(refresh)).route("/v1/home/closed", put(close))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn items_keep_only_known_chats_once() {
        let rooms = vec![("!a".to_string(), "Dana".to_string()), ("!b".to_string(), "Work group".to_string())];
        let named = |n: &str| chat_named(n, &[("!j".into(), "🥋 Judo Kids 2026".into()), ("!1".into(), "Dana!".into()), ("!2".into(), "Dana?".into())]).map(|r| r.0.clone());
        assert_eq!(named("judo kids 2026").as_deref(), Some("!j"), "models drop the emoji");
        assert_eq!((named("dana"), named("🥋")), (None, None), "never a guess between two");
        let text = r#"Sure: {"summary":"A calm day.","items":[{"chat":"Dana","line":"Asked about Friday","reply":true},
            {"chat":"Nobody","line":"x"},{"chat":"Dana","line":"again"},{"chat":"Work group","line":"Shared the plan"}]}"#;
        let r = parse(text, &rooms, 5).unwrap();
        assert_eq!(r.summary, "A calm day.");
        assert_eq!(r.items.len(), 2);
        assert!(r.items[0].reply && r.items[0].chat == "!a");
        assert!(!r.items[1].reply);
    }

    #[test]
    fn empty_answer_is_no_recap() {
        assert!(parse("{}", &[], 1).is_none());
        assert!(parse("not json", &[], 1).is_none());
    }
}
