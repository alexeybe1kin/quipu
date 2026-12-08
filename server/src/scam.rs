//! Scam check: when someone new writes (a one-to-one chat where only they have written, started in the last
//! two weeks), social-core searches the web for their profile photo with Google Cloud Vision (web detection:
//! the pages that show the same or a similar photo, Pinterest and stock sites included), reads their first
//! messages for scam openers, then keeps a 0-100 risk score with the signs behind it (scam_signs.rs). When the
//! AI is set up (Settings > AI) and the chat is not AI-off, the model also reads a fact sheet about the chat and
//! judges it for any kind of scam (scam_ai.rs); the higher score wins.
//! The photo search needs the Vision key (Settings > Keys, or QUIPU_VISION_KEY in server/.env); without it only the messages are checked.
//! The owner can run the check on any one-to-one chat. A chat the owner trusts is never checked on its own and,
//! like one whose check the owner hid, leaves Home's list. Results live with the owner's settings.

use crate::App;
use crate::api::{Res, internal};
use crate::scam_signs::{Check, Found, PhotoState, judge, merge_ai, read_vision};
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use base64ct::Encoding;
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS checks(room TEXT PRIMARY KEY, photo TEXT, result TEXT NOT NULL, ts INTEGER NOT NULL);";

const VISION_URL: &str = "https://vision.googleapis.com/v1/images:annotate";
const NEW_FOR_MS: i64 = 14 * 24 * 3600 * 1000;
const FIRST_MSGS: i64 = 20;
const MAX_PHOTO: usize = 4 << 20;
const PHOTO_SIZE: (u32, u32) = (640, 640);
const TICK: Duration = Duration::from_secs(60);
const PER_TICK: usize = 3;
const LIMIT: Duration = Duration::from_secs(30);
/// Chats the owner trusts are not checked on their own and leave Home's list.
const NOT_TRUSTED: &str = "coalesce(r.trust,'')<>'trusted'";

/// A new person's chat: one-to-one, they wrote, you never did, and it started after ?1.
const NEW: &str = "r.hidden=0 AND r.grp=0 AND r.peer IS NOT NULL
  AND EXISTS(SELECT 1 FROM messages m WHERE m.room=r.id AND m.me=0)
  AND NOT EXISTS(SELECT 1 FROM messages m WHERE m.room=r.id AND m.me=1 AND m.sched=0)
  AND (SELECT min(ts) FROM messages m WHERE m.room=r.id) > ?1";

struct Input { photo: Option<String>, texts: Vec<String> }

impl Store {
    fn is_new(&self, room: &str, now: i64) -> R<bool> {
        let sql = format!("SELECT 1 FROM rooms r WHERE r.id=?2 AND {NEW}");
        self.0.query_row(&sql, params![now - NEW_FOR_MS, room], |_| Ok(())).optional().map(|o| o.is_some())
    }

    /// Every new person's chat for Home, newest first: not trusted, check not hidden.
    fn new_people(&self, now: i64) -> R<Vec<String>> {
        let sql = format!("SELECT r.id FROM rooms r WHERE {NEW} AND {NOT_TRUSTED} AND r.scam_hidden=0 ORDER BY r.last_ts DESC");
        self.0.prepare(&sql)?.query_map([now - NEW_FOR_MS], |r| r.get(0))?.collect()
    }

    /// New people's chats with no check yet, newest first (trusted ones are never checked on their own).
    fn unchecked_new(&self, now: i64) -> R<Vec<String>> {
        let sql = format!("SELECT r.id FROM rooms r WHERE {NEW} AND {NOT_TRUSTED} AND NOT EXISTS(SELECT 1 FROM checks c WHERE c.room=r.id) ORDER BY r.last_ts DESC");
        self.0.prepare(&sql)?.query_map([now - NEW_FOR_MS], |r| r.get(0))?.collect()
    }

    /// Their photo (mxc) and first messages; None for groups and unknown chats.
    fn check_input(&self, room: &str) -> R<Option<Input>> {
        let photo: Option<Option<String>> = self.0.query_row(
            "SELECT coalesce(m.photo, r.photo) FROM rooms r LEFT JOIN members m ON m.room=r.id AND m.user=r.peer
             WHERE r.id=?1 AND r.hidden=0 AND r.grp=0 AND r.peer IS NOT NULL", [room], |r| r.get(0),
        ).optional()?;
        let Some(photo) = photo else { return Ok(None) };
        let texts = self.0.prepare("SELECT body FROM messages WHERE room=?1 AND me=0 AND deleted=0 AND body<>'' ORDER BY ts LIMIT ?2")?
            .query_map(params![room, FIRST_MSGS], |r| r.get(0))?.collect::<R<_>>()?;
        Ok(Some(Input { photo: photo.filter(|p| !p.is_empty()), texts }))
    }

    fn saved_check(&self, room: &str) -> R<Option<Check>> {
        let v: Option<String> = self.0.query_row("SELECT result FROM checks WHERE room=?1", [room], |r| r.get(0)).optional()?;
        Ok(v.and_then(|v| serde_json::from_str(&v).ok()))
    }

    fn save_check(&self, room: &str, photo: Option<&str>, c: &Check) -> R<()> {
        let v = serde_json::to_string(c).unwrap_or_default();
        self.0.execute("INSERT INTO checks(room,photo,result,ts) VALUES(?1,?2,?3,?4)
                        ON CONFLICT(room) DO UPDATE SET photo=excluded.photo, result=excluded.result, ts=excluded.ts",
            params![room, photo, v, c.at]).map(|_| ())
    }
}

fn vision_key(app: &App) -> Option<String> { crate::keys::lookup(app, "vision") }

/// Fetches the photo from Matrix and asks Vision where else it appears.
async fn search_photo(app: &App, mxc: &str, key: &str) -> Result<Found, String> {
    let (server, id) = mxc.strip_prefix("mxc://").and_then(|r| r.split_once('/')).ok_or("not a Matrix photo")?;
    let res = app.mx.media(server, id, Some(PHOTO_SIZE), None).await.map_err(|e| format!("photo: {e}"))?;
    if !res.status().is_success() { return Err(format!("photo: {}", res.status())) }
    let bytes = res.bytes().await.map_err(|e| format!("photo: {}", e.without_url()))?;
    if bytes.is_empty() || bytes.len() > MAX_PHOTO { return Err("photo too large or empty".into()) }
    let body = json!({ "requests": [{ "image": { "content": base64ct::Base64::encode_string(&bytes) },
        "features": [{ "type": "WEB_DETECTION", "maxResults": 20 }] }] });
    let http = reqwest::Client::builder().timeout(LIMIT).build().map_err(|e| e.to_string())?;
    // The key goes in a header, so it never lands in a logged URL.
    let res = http.post(VISION_URL).header("X-goog-api-key", key).json(&body).send().await.map_err(|e| format!("vision: {}", e.without_url()))?;
    let status = res.status();
    let v: serde_json::Value = res.json().await.map_err(|e| format!("vision: {}", e.without_url()))?;
    if !status.is_success() { return Err(format!("vision {status}: {}", v["error"]["message"].as_str().unwrap_or(""))) }
    let r = &v["responses"][0];
    if let Some(m) = r["error"]["message"].as_str() { return Err(format!("vision: {m}")) }
    Ok(read_vision(&r["webDetection"]))
}

/// Runs the check for one chat and keeps the result. None when it is not a one-to-one chat.
pub async fn run_check(app: &App, room: &str) -> Result<Option<Check>, String> {
    let input = app.store().check_input(room).map_err(|e| e.to_string())?;
    let Some(input) = input else { return Ok(None) };
    let (state, found) = match (&input.photo, vision_key(app)) {
        (None, _) => (PhotoState::None, None),
        (Some(_), None) => (PhotoState::NoKey, None),
        (Some(p), Some(k)) => match search_photo(app, p, &k).await {
            Ok(f) => (PhotoState::Searched, Some(f)),
            Err(e) => { tracing::warn!("scam check {room}: {e}"); (PhotoState::Failed, None) }
        },
    };
    let now = crate::when::now_ms();
    let check = judge(&input.texts, state, found, now);
    let check = match crate::scam_ai::judge_ai(app, room, &check, now).await {
        Ok(Some((score, signs))) => merge_ai(check, score, signs),
        Ok(None) => check,
        Err(e) => { tracing::warn!("scam check {room}: AI: {e}"); check }
    };
    app.store().save_check(room, input.photo.as_deref(), &check).map_err(|e| e.to_string())?;
    Ok(Some(check))
}

/// Checks new people as they write.
pub async fn run(app: Arc<App>) {
    loop {
        tokio::time::sleep(TICK).await;
        let due = match app.store().unchecked_new(crate::when::now_ms()) { Ok(d) => d, Err(e) => { tracing::error!("{e}"); continue } };
        for room in due.into_iter().take(PER_TICK) {
            match run_check(&app, &room).await {
                Ok(Some(c)) => {
                    tracing::info!("scam check {room}: {} ({})", c.score, c.level);
                    // A new person is also looked up once: public accounts under the same user name.
                    if !app.store().has_lookup(&room).unwrap_or(true) { if let Err(e) = crate::lookup::run_lookup(&app, &room, None).await { tracing::warn!("lookup {room}: {e}") } }
                }
                Ok(None) => {}
                Err(e) => tracing::warn!("scam check {room}: {e}"),
            }
        }
    }
}

#[derive(Serialize)]
struct NewPerson { chat: String, check: Option<Check> }

/// `GET /v1/checks/new`: everyone new (for Home), with their last check.
async fn list_new(State(app): State<Arc<App>>) -> Res<Json<Vec<NewPerson>>> {
    let store = app.store();
    let ids = store.new_people(crate::when::now_ms()).map_err(internal)?;
    let people = ids.into_iter().map(|id| Ok(NewPerson { check: store.saved_check(&id)?, chat: id })).collect::<R<Vec<_>>>().map_err(internal)?;
    Ok(Json(people))
}

#[derive(Serialize)]
struct View { new: bool, check: Option<Check>, #[serde(rename = "canSearch")] can_search: bool }

/// `GET /v1/chats/{id}/check`: whether this is a new person, and the last check.
async fn get_check(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<Json<View>> {
    // Read the key before taking the store: lookup locks the store itself, and the lock is not re-entrant.
    let can_search = vision_key(&app).is_some();
    let store = app.store();
    if !store.has_room(&id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    let new = store.is_new(&id, crate::when::now_ms()).map_err(internal)?;
    Ok(Json(View { new, check: store.saved_check(&id).map_err(internal)?, can_search }))
}

/// `POST /v1/chats/{id}/check`: runs it now.
async fn post_check(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<Json<Check>> {
    if !app.store().has_room(&id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    match run_check(&app, &id).await {
        Ok(Some(c)) => Ok(Json(c)),
        Ok(None) => Err((StatusCode::BAD_REQUEST, "Only one-to-one chats can be checked".into())),
        Err(e) => Err(internal(e)),
    }
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/chats/{id}/check", get(get_check).post(post_check)).route("/v1/checks/new", get(list_new))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        let s = Store::open(":memory:").unwrap();
        s.0.execute_batch("INSERT INTO rooms(id,name,pf,grp,peer) VALUES('!new','N','wa',0,'@whatsapp_1:h'),('!old','O','wa',0,'@whatsapp_2:h'),('!grp','G','wa',1,NULL),
              ('!new2','N2','wa',0,'@whatsapp_3:h'),('!new3','N3','wa',0,'@whatsapp_4:h');
            UPDATE rooms SET trust='trusted' WHERE id='!new2'; UPDATE rooms SET last_ts=2 WHERE id='!new'; UPDATE rooms SET scam_hidden=1, trust='careful' WHERE id='!new3';
            INSERT INTO messages(id,room,ts,sender,me,body) VALUES('a','!new',1000,'@whatsapp_1:h',0,'hello dear'),
              ('b','!old',1000,'@whatsapp_2:h',0,'hi'),('c','!old',2000,'@me:h',1,'hey'),('d','!grp',1000,'@x:h',0,'yo'),
              ('e','!new2',1000,'@whatsapp_3:h',0,'hi'),('f','!new3',1000,'@whatsapp_4:h',0,'hi');").unwrap();
        s
    }

    #[test]
    fn finds_new_people_only() {
        let s = store();
        assert!(s.is_new("!new", 2000).unwrap());
        assert!(!s.is_new("!old", 2000).unwrap(), "you already answered");
        assert!(!s.is_new("!grp", 2000).unwrap(), "groups are not people");
        assert!(!s.is_new("!new", 1000 + NEW_FOR_MS + 1).unwrap(), "too long ago");
        assert!(s.is_new("!new2", 2000).unwrap(), "trusting someone does not make them known");
        assert_eq!(s.unchecked_new(2000).unwrap(), vec!["!new".to_string(), "!new3".to_string()], "trusted chats are not checked");
        assert_eq!(s.new_people(2000).unwrap(), vec!["!new".to_string()], "trusted and hidden chats leave Home");
    }

    #[test]
    fn trust_and_hiding_round_trip_and_leave_home() {
        use crate::store::{Setting, Trust};
        let s = store();
        let sig = crate::media::Signer::new(&["k".repeat(24)]);
        let json = |s: &Store| serde_json::to_value(s.chat("!new", &sig).unwrap().unwrap()).unwrap();
        assert!(json(&s).get("trust").is_none() && json(&s).get("scamHidden").is_none(), "not set: left out");
        assert_eq!(Trust::parse("careful"), Some(Trust::Careful));
        assert!(Trust::parse("maybe").is_none());
        assert!(s.set_trust("!new", Trust::Careful).unwrap());
        assert!(s.set_flag("!new", Setting::ScamHidden, 1).unwrap());
        assert_eq!((json(&s)["trust"].as_str(), json(&s)["scamHidden"].as_bool()), (Some("careful"), Some(true)));
        assert!(!s.new_people(2000).unwrap().contains(&"!new".to_string()), "hidden");
        s.set_flag("!new", Setting::ScamHidden, 0).unwrap();
        assert!(s.new_people(2000).unwrap().contains(&"!new".to_string()), "careful still shows");
        s.set_trust("!new", Trust::Trusted).unwrap();
        assert_eq!(json(&s)["trust"].as_str(), Some("trusted"));
        assert!(!s.new_people(2000).unwrap().contains(&"!new".to_string()) && !s.unchecked_new(2000).unwrap().contains(&"!new".to_string()));
        s.set_trust("!new", Trust::None).unwrap();
        assert!(json(&s).get("trust").is_none(), "none clears it");
        assert!(!s.set_trust("!nope", Trust::Trusted).unwrap());
    }

    #[test]
    fn keeps_and_reads_back_a_result() {
        let s = store();
        let input = s.check_input("!new").unwrap().unwrap();
        assert_eq!(input.texts, vec!["hello dear".to_string()]);
        assert!(input.photo.is_none());
        assert!(s.check_input("!grp").unwrap().is_none());
        let c = judge(&input.texts, PhotoState::None, None, 5);
        s.save_check("!new", None, &c).unwrap();
        let back = s.saved_check("!new").unwrap().unwrap();
        assert_eq!((back.score, back.photo, back.signs), (c.score, PhotoState::None, c.signs));
        assert_eq!(s.unchecked_new(2000).unwrap(), vec!["!new3".to_string()]);
    }
}
