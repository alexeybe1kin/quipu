//! Auto streak. TikTok counts a streak while both people write every day; Quipu keeps the owner's side going.
//! Once a minute, for each TikTok one-to-one chat whose streak is on, after the set time (the owner's timezone)
//! and when the owner has not written to that person today, social-core sends one message: one of the owner's
//! list, or a short line the AI writes in the chat's language (the list when the AI is not set up, fails, or the
//! chat has AI off). With `both`, only while the other person keeps writing too (since the start of yesterday).
//! Settings are global (kv `streak`) with a per-chat override (on / off / follow, own message, own time).

use crate::App;
use crate::ai_context::talk;
use crate::api::{Res, internal};
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, put};
use axum::{Json, Router};
use chrono::{DateTime, NaiveTime, TimeZone, Utc};
use chrono_tz::Tz;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS streaks(room TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'auto',
  text TEXT, at TEXT, last_day TEXT, last_ts INTEGER);";

/// Apps that count streaks.
const APPS: [&str; 1] = ["tt"];
const TICK: Duration = Duration::from_secs(60);
const KEY: &str = "streak";
const MAX_TEXTS: usize = 20;
const MAX_TEXT: usize = 200;
/// Tries per chat per day before giving up until tomorrow (a failing bridge must not retry all day).
const MAX_TRIES: u32 = 3;
/// Messages of the chat the AI sees.
const AI_LINES: i64 = 12;
const AI_MAX_CHARS: usize = 120;

const AI_SYSTEM: &str = "You keep a TikTok chat streak alive for the owner. Write ONE short, casual, friendly message \
(at most 8 words, may include one emoji) the owner could send to this person today. Match the language and tone of \
the conversation. The owner's own messages are signed \"Me\"; write as the owner. \
Do not ask for anything, do not mention streaks, do not repeat a recent message. Answer with the \
message only.";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StreakConf { pub on: bool, pub at: String, pub what: String, pub texts: Vec<String>, pub both: bool, pub tz: String }

impl Default for StreakConf {
    fn default() -> Self {
        Self { on: false, at: "21:00".into(), what: "text".into(), texts: vec!["🔥".into()], both: true, tz: "UTC".into() }
    }
}

#[derive(Deserialize, Default)]
struct ConfPatch { on: Option<bool>, at: Option<String>, what: Option<String>, texts: Option<Vec<String>>, both: Option<bool>, tz: Option<String> }

#[derive(Deserialize)]
struct ChatBody { mode: String, text: Option<String>, at: Option<String> }

#[derive(Serialize)]
struct ChatState { chat: String, name: String, photo: Option<String>, mode: String, text: Option<String>, at: Option<String>, on: bool, last: Option<i64> }

#[derive(Serialize)]
struct StreakState { conf: StreakConf, chats: Vec<ChatState> }

/// One TikTok chat and its own settings.
#[derive(Debug, Clone)]
struct Row { room: String, name: String, photo: Option<String>, mode: String, text: Option<String>, at: Option<String>, last_day: Option<String>, last_ts: Option<i64>, ai_off: bool }

impl Row {
    fn on(&self, c: &StreakConf) -> bool { match self.mode.as_str() { "on" => true, "off" => false, _ => c.on } }
}

impl Store {
    fn streak_conf(&self) -> R<StreakConf> {
        Ok(self.get(KEY)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
    }

    fn streak_rows(&self) -> R<Vec<Row>> {
        let apps = APPS.iter().map(|a| format!("'{a}'")).collect::<Vec<_>>().join(",");
        self.0.prepare(&format!("SELECT r.id, r.name, r.photo, coalesce(s.mode,'auto'), s.text, s.at, s.last_day, s.last_ts, r.ai_off
            FROM rooms r LEFT JOIN streaks s ON s.room = r.id WHERE r.grp=0 AND r.hidden=0 AND r.pf IN ({apps}) ORDER BY r.last_ts DESC"))?
            .query_map([], |r| Ok(Row { room: r.get(0)?, name: r.get(1)?, photo: r.get(2)?, mode: r.get(3)?, text: r.get(4)?, at: r.get(5)?,
                last_day: r.get(6)?, last_ts: r.get(7)?, ai_off: r.get(8)? }))?.collect()
    }

    fn set_chat_streak(&self, room: &str, mode: &str, text: Option<&str>, at: Option<&str>) -> R<()> {
        self.0.execute("INSERT INTO streaks(room, mode, text, at) VALUES(?1, ?2, ?3, ?4)
            ON CONFLICT(room) DO UPDATE SET mode=excluded.mode, text=excluded.text, at=excluded.at", params![room, mode, text, at]).map(|_| ())
    }

    fn streak_sent(&self, room: &str, day: &str, ts: i64) -> R<()> {
        self.0.execute("INSERT INTO streaks(room, last_day, last_ts) VALUES(?1, ?2, ?3)
            ON CONFLICT(room) DO UPDATE SET last_day=excluded.last_day, last_ts=excluded.last_ts", params![room, day, ts]).map(|_| ())
    }

    /// Whether the owner (`me`) or the other person wrote in the room at or after `since` (ms).
    fn wrote_since(&self, room: &str, me: bool, since: i64) -> R<bool> {
        Ok(self.0.query_row("SELECT 1 FROM messages WHERE room=?1 AND me=?2 AND ts>=?3 AND sched=0 AND deleted=0 LIMIT 1",
            params![room, me, since], |_| Ok(())).optional()?.is_some())
    }
}

fn valid_time(s: &str) -> bool { NaiveTime::parse_from_str(s, "%H:%M").is_ok() }

fn check_conf(c: &StreakConf) -> Result<(), String> {
    if !valid_time(&c.at) { return Err("The time must be HH:MM".into()) }
    if c.what != "text" && c.what != "ai" { return Err("What to send is text or ai".into()) }
    if c.texts.is_empty() || c.texts.len() > MAX_TEXTS { return Err(format!("Keep 1 to {MAX_TEXTS} messages")) }
    if c.texts.iter().any(|t| t.trim().is_empty() || t.chars().count() > MAX_TEXT) { return Err(format!("Each message is 1 to {MAX_TEXT} characters")) }
    if c.tz.parse::<Tz>().is_err() { return Err("Unknown timezone".into()) }
    Ok(())
}

/// Whether the chat is due at `now`: on, past its time today, not sent today, the owner silent today, and (with
/// `both`) the other person wrote since the start of yesterday.
fn is_due(store: &Store, c: &StreakConf, row: &Row, now: DateTime<Utc>) -> R<bool> {
    if !row.on(c) { return Ok(false) }
    let tz: Tz = c.tz.parse().unwrap_or(Tz::UTC);
    let local = now.with_timezone(&tz);
    let today = local.date_naive();
    if row.last_day.as_deref() == Some(today.to_string().as_str()) { return Ok(false) }
    let at = NaiveTime::parse_from_str(row.at.as_deref().unwrap_or(&c.at), "%H:%M").unwrap_or(NaiveTime::MIN);
    if local.time() < at { return Ok(false) }
    let start = |d: chrono::NaiveDate| tz.from_local_datetime(&d.and_time(NaiveTime::MIN)).earliest().map(|t| t.timestamp_millis()).unwrap_or(0);
    if store.wrote_since(&row.room, true, start(today))? { return Ok(false) }
    if c.both && !store.wrote_since(&row.room, false, start(today.pred_opt().unwrap_or(today)))? { return Ok(false) }
    Ok(true)
}

/// The chat's own message, else one of the list (`salt` picks which).
fn pick(c: &StreakConf, row: &Row, salt: usize) -> String {
    if let Some(t) = row.text.as_ref().filter(|t| !t.trim().is_empty()) { return t.clone() }
    c.texts.get(salt % c.texts.len().max(1)).cloned().unwrap_or_else(|| "🔥".into())
}

/// The AI's line for this chat, or None (then a listed message is sent).
async fn ai_line(ai: &crate::ai_model::Conf, context: &str) -> Option<String> {
    if ai.missing_key() || ai.model.trim().is_empty() || ai.url.is_empty() { return None }
    let text = crate::emergency::ask_text(ai, AI_SYSTEM, &format!("The chat so far:\n{context}\nWrite today's message.")).await
        .map_err(|e| tracing::warn!("streak message: {e}")).ok()?;
    own_words(&text)
}

/// The message in the answer. Anything that looks like data or a signed line is not sent to a person.
fn own_words(answer: &str) -> Option<String> {
    let line = answer.trim().lines().next().unwrap_or_default().trim().trim_matches('"').trim().to_string();
    let odd = line.contains(['{', '}', '[', ']']) || line.starts_with("```") || line.starts_with(&format!("{}:", crate::ai_names::ME));
    (!line.is_empty() && !odd && line.chars().count() <= AI_MAX_CHARS).then_some(line)
}

async fn tick(app: &App, tries: &mut HashMap<(String, String), u32>) {
    let (c, rows) = { let s = app.store(); match (s.streak_conf(), s.streak_rows()) { (Ok(c), Ok(r)) => (c, r), _ => return } };
    let now = Utc::now();
    let day = now.with_timezone(&c.tz.parse::<Tz>().unwrap_or(Tz::UTC)).date_naive().to_string();
    tries.retain(|(_, d), _| *d == day);
    for row in rows {
        let due = is_due(&app.store(), &c, &row, now);
        if !matches!(due, Ok(true)) { continue }
        let n = tries.entry((row.room.clone(), day.clone())).or_insert(0);
        if *n >= MAX_TRIES { continue }
        *n += 1;
        let ai = if c.what == "ai" && !row.ai_off && row.text.is_none() {
            let ctx = {
                let store = app.store();
                store.owner_clock(Some(&c.tz), crate::when::now_ms()).and_then(|clock| talk(&store, &row.room, AI_LINES, i64::MAX, clock, |_| ""))
            };
            ai_line(&crate::ai_model::load(app), &ctx.ok().flatten().map(|t| t.text).unwrap_or_default()).await
        } else { None };
        let text = ai.unwrap_or_else(|| pick(&c, &row, (now.timestamp() / 60) as usize));
        let content = crate::matrix::text_content(&text, None);
        match app.mx.send(&row.room, "m.room.message", &content).await {
            Ok(event) => {
                if let Err(e) = app.store().streak_sent(&row.room, &day, crate::when::now_ms()) { tracing::error!("streak: {e}") }
                if let Err(e) = app.record_sent(&row.room, &event, &content) { tracing::error!("streak: {e:?}") }
                tracing::info!("streak kept with {}", row.room);
            }
            Err(e) => tracing::warn!("streak send to {}: {e}", row.room),
        }
    }
}

pub async fn run(app: Arc<App>) {
    let mut tries = HashMap::new();
    loop {
        tokio::time::sleep(TICK).await;
        tick(&app, &mut tries).await;
    }
}

fn state(app: &App) -> Res<StreakState> {
    let store = app.store();
    let conf = store.streak_conf().map_err(internal)?;
    let chats = store.streak_rows().map_err(internal)?.into_iter().map(|r| ChatState {
        on: r.on(&conf), chat: r.room, name: r.name, photo: r.photo.and_then(|p| app.signer.path(&p, Some((96, 96)))),
        mode: r.mode, text: r.text, at: r.at, last: r.last_ts,
    }).collect();
    Ok(StreakState { conf, chats })
}

fn bad(m: impl Into<String>) -> (StatusCode, String) { (StatusCode::BAD_REQUEST, m.into()) }

/// `GET /v1/streak`.
async fn get_state(State(app): State<Arc<App>>) -> Res<Json<StreakState>> { state(&app).map(Json) }

/// `PUT /v1/streak`: changes the global settings (any field).
async fn put_conf(State(app): State<Arc<App>>, Json(p): Json<ConfPatch>) -> Res<Json<StreakState>> {
    {
        let store = app.store();
        let mut c = store.streak_conf().map_err(internal)?;
        if let Some(v) = p.on { c.on = v }
        if let Some(v) = p.at { c.at = v }
        if let Some(v) = p.what { c.what = v }
        if let Some(v) = p.texts { c.texts = v.into_iter().map(|t| t.trim().to_string()).collect() }
        if let Some(v) = p.both { c.both = v }
        if let Some(v) = p.tz { c.tz = v }
        check_conf(&c).map_err(bad)?;
        store.set(KEY, &serde_json::to_string(&c).map_err(internal)?).map_err(internal)?;
    }
    state(&app).map(Json)
}

/// `PUT /v1/streak/chats/{id}`: one TikTok chat's own setting.
async fn put_chat(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<ChatBody>) -> Res<Json<StreakState>> {
    if !["auto", "on", "off"].contains(&b.mode.as_str()) { return Err(bad("Mode is auto, on or off")) }
    let text = b.text.as_deref().map(str::trim).filter(|t| !t.is_empty());
    if text.is_some_and(|t| t.chars().count() > MAX_TEXT) { return Err(bad(format!("At most {MAX_TEXT} characters"))) }
    let at = b.at.as_deref().filter(|a| !a.is_empty());
    if at.is_some_and(|a| !valid_time(a)) { return Err(bad("The time must be HH:MM")) }
    {
        let store = app.store();
        if !store.streak_rows().map_err(internal)?.iter().any(|r| r.room == id) { return Err((StatusCode::NOT_FOUND, "Not a TikTok chat".into())) }
        store.set_chat_streak(&id, &b.mode, text, at).map_err(internal)?;
    }
    state(&app).map(Json)
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/streak", get(get_state).put(put_conf)).route("/v1/streak/chats/{id}", put(put_chat))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(h: u32, m: u32) -> DateTime<Utc> { on(5, h, m) }
    fn on(d: u32, h: u32, m: u32) -> DateTime<Utc> { Utc.with_ymd_and_hms(2026, 12, d, h, m, 0).unwrap() }
    /// 2026-12-05 00:00 in Jerusalem (UTC+2) = 2026-12-04 22:00 UTC.
    fn jlm_midnight() -> i64 { Utc.with_ymd_and_hms(2026, 12, 4, 22, 0, 0).unwrap().timestamp_millis() }

    fn store() -> Store {
        let s = Store::open(":memory:").unwrap();
        s.0.execute_batch("INSERT INTO rooms(id,name,pf,grp) VALUES('!t','Noa','tt',0),('!w','Dan','wa',0),('!g','Group','tt',1);").unwrap();
        s
    }
    fn conf() -> StreakConf { StreakConf { on: true, at: "20:00".into(), tz: "Asia/Jerusalem".into(), ..Default::default() } }
    fn msg(s: &Store, id: &str, me: bool, ts: i64) {
        s.0.execute("INSERT INTO messages(id,room,ts,sender,me,body) VALUES(?1,'!t',?2,'@x:h',?3,'hi')", params![id, ts, me]).unwrap();
    }

    #[test]
    fn lists_only_tiktok_one_to_one_chats() {
        let rows = store().streak_rows().unwrap();
        assert_eq!(rows.iter().map(|r| r.room.as_str()).collect::<Vec<_>>(), vec!["!t"]);
    }

    #[test]
    fn sends_after_the_time_when_the_owner_was_quiet_and_they_wrote() {
        let s = store();
        let c = conf();
        let row = || s.streak_rows().unwrap().remove(0);
        msg(&s, "them-yesterday", false, jlm_midnight() - 3_600_000);
        assert!(!is_due(&s, &c, &row(), at(17, 59)).unwrap(), "19:59 local is before 20:00");
        assert!(is_due(&s, &c, &row(), at(18, 30)).unwrap());
        msg(&s, "me-today", true, jlm_midnight() + 60_000);
        assert!(!is_due(&s, &c, &row(), at(18, 30)).unwrap(), "already wrote today");
    }

    #[test]
    fn respects_both_sent_today_and_the_per_chat_override() {
        let s = store();
        let mut c = conf();
        let row = || s.streak_rows().unwrap().remove(0);
        assert!(!is_due(&s, &c, &row(), at(18, 30)).unwrap(), "they have not written since yesterday");
        c.both = false;
        assert!(is_due(&s, &c, &row(), at(18, 30)).unwrap());
        s.streak_sent("!t", "2026-12-05", 1).unwrap();
        assert!(!is_due(&s, &c, &row(), at(18, 30)).unwrap(), "once a day");
        assert!(!is_due(&s, &c, &row(), at(22, 30)).unwrap(), "00:30 local next day is before 20:00");
        assert!(is_due(&s, &c, &row(), on(6, 18, 30)).unwrap(), "the next day it is due again");
        s.set_chat_streak("!t", "off", None, None).unwrap();
        assert!(!is_due(&s, &c, &row(), on(6, 18, 30)).unwrap());
        c.on = false;
        s.set_chat_streak("!t", "on", Some("yo"), Some("23:00")).unwrap();
        let r = row();
        assert!(!is_due(&s, &c, &r, on(6, 20, 30)).unwrap(), "own time 23:00 local not reached");
        assert!(is_due(&s, &c, &r, on(6, 21, 30)).unwrap(), "on for this chat while off for everyone");
        assert_eq!(pick(&c, &r, 0), "yo");
    }

    #[test]
    fn only_a_plain_line_is_sent() {
        assert_eq!(own_words("\"hey, how was training? 🔥\"\n").as_deref(), Some("hey, how was training? 🔥"));
        for bad in ["", "{", "{\"message\": \"hi\"}", "Me: hi", "```"] { assert_eq!(own_words(bad), None, "{bad}") }
    }

    #[test]
    fn checks_settings() {
        assert!(check_conf(&conf()).is_ok());
        assert!(check_conf(&StreakConf { at: "25:00".into(), ..conf() }).is_err());
        assert!(check_conf(&StreakConf { texts: vec![], ..conf() }).is_err());
        assert!(check_conf(&StreakConf { tz: "Mars/Base".into(), ..conf() }).is_err());
        assert!(check_conf(&StreakConf { what: "gif".into(), ..conf() }).is_err());
    }
}
