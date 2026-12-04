//! Emergencies: the AI reads new incoming messages and decides when one must reach the owner right now, even in
//! Do not disturb (someone in danger, hurt, missing, a family crisis, an explicit urgent call for help). Every 30 s
//! social-core rates the newest unrated messages of a few chats with the model chosen in Settings > AI
//! (ai_model.rs), once each. An emergency is kept in a log, flags its chat ("em" on the Chat) for 24 hours or until
//! the owner handles it, and is pushed to the phone whatever the Modes say. Chats with AI off are never read,
//! and messages older than two hours (backfilled history) are never rated.

use crate::App;
use crate::ai_model::{Conf, authed};
use crate::api::{Res, internal};
use crate::model::Event;
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{Local, TimeZone};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS emergencies(id INTEGER PRIMARY KEY, room TEXT NOT NULL, msg TEXT NOT NULL UNIQUE,
  ts INTEGER NOT NULL, reason TEXT NOT NULL, quote TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS emergencies_room ON emergencies(room, handled, ts);";

const TICK: Duration = Duration::from_secs(30);
const PER_TICK: i64 = 6;
/// Only messages that arrived in the last two hours are rated (never old history loaded from Matrix).
const FRESH_MS: i64 = 2 * 3600 * 1000;
/// An unhandled emergency flags its chat this long.
const OPEN_MS: i64 = 24 * 3600 * 1000;
/// Messages of the chat the model sees, new and earlier ones together.
const WINDOW: i64 = 10;
/// After this many failed tries for a room its messages count as rated, so one bad room cannot loop forever.
const MAX_FAILS: u32 = 3;
/// A small model on a plain processor may need a while.
const LIMIT: Duration = Duration::from_secs(120);
const MAX_TEXT: usize = 500;
const MAX_REASON: usize = 200;
const MAX_QUOTE: usize = 120;
const LIST: i64 = 100;

/// An incoming message worth rating: someone else's text, not deleted, not scheduled, not a bridge notice.
const INCOMING: &str = "m.me=0 AND m.deleted=0 AND m.sched=0 AND m.body<>'' AND coalesce(m.content,'') NOT LIKE '%\"m.notice\"%'";

const SYSTEM: &str = "You watch the owner's incoming messages and decide whether something is an EMERGENCY: \
something that must reach the owner right now, even in Do not disturb. Emergencies: someone is in danger, injured or \
ill; an accident; a crime; a missing person; a family crisis; an explicit urgent call for help (\"call me now, it's \
urgent\", \"please answer, something happened\"). NOT emergencies: ordinary urgency, deadlines, plans, work, sales, \
spam, scams, jokes and exaggeration (\"I'm dying lol\"), news, group chatter. Messages may be in any language \
(Hebrew, Russian, English and others). Judge only the messages marked NEW; earlier ones are context. When unsure, \
answer false. Answer with JSON only, exactly: {\"emergency\": true or false, \"reason\": \"<one short sentence in \
English>\", \"quote\": \"<the key words from the message, at most 120 characters>\"}";

/// One message the model sees.
#[derive(Debug, Clone)]
struct Line { id: String, ts: i64, me: bool, who: String, text: String }

/// A chat to rate: its name, whether it is a group, how far it was rated, and its last messages (oldest first).
struct Window { name: String, group: bool, rated: i64, lines: Vec<Line> }

impl Window {
    /// Incoming messages the model has not rated yet (and fresh enough to rate).
    fn new_lines(&self, now: i64) -> Vec<&Line> {
        self.lines.iter().filter(|l| !l.me && l.ts > self.rated && l.ts > now - FRESH_MS).collect()
    }
}

#[derive(Debug, PartialEq)]
struct Verdict { emergency: bool, reason: String, quote: String }

#[derive(Serialize)]
struct Logged { id: i64, chat: String, name: String, pf: String, ts: i64, reason: String, quote: String, handled: bool }

impl Store {
    /// Chats with unrated fresh incoming messages, newest first.
    fn em_due(&self, now: i64) -> R<Vec<String>> {
        let sql = format!("SELECT r.id FROM rooms r WHERE r.hidden=0 AND r.ai_off=0
            AND EXISTS(SELECT 1 FROM messages m WHERE m.room=r.id AND {INCOMING} AND m.ts>r.em_rated AND m.ts>?1)
            ORDER BY r.last_ts DESC LIMIT ?2");
        self.0.prepare(&sql)?.query_map(params![now - FRESH_MS, PER_TICK], |r| r.get(0))?.collect()
    }

    fn em_window(&self, room: &str) -> R<Option<Window>> {
        let head: Option<(String, bool, i64)> = self.0.query_row(
            "SELECT name, grp, em_rated FROM rooms WHERE id=?1 AND hidden=0 AND ai_off=0", [room],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
        let Some((name, group, rated)) = head else { return Ok(None) };
        let sql = "SELECT m.id, m.ts, m.me, m.sender, m.body, coalesce(mb.name,'') FROM messages m
            LEFT JOIN members mb ON mb.room=m.room AND mb.user=m.sender
            WHERE m.room=?1 AND m.deleted=0 AND m.sched=0 AND m.body<>'' ORDER BY m.ts DESC LIMIT ?2";
        let mut lines = self.0.prepare(sql)?.query_map(params![room, WINDOW], |r| {
            let (me, sender, name): (bool, String, String) = (r.get(2)?, r.get(3)?, r.get(5)?);
            let who = if me { "You".into() } else if name.is_empty() { short_id(&sender) } else { name };
            Ok(Line { id: r.get(0)?, ts: r.get(1)?, me, who, text: r.get(4)? })
        })?.collect::<R<Vec<_>>>()?;
        lines.reverse();
        Ok(Some(Window { name, group, rated, lines }))
    }

    fn set_em_rated(&self, room: &str, ts: i64) -> R<()> {
        self.0.execute("UPDATE rooms SET em_rated=max(em_rated,?2) WHERE id=?1", params![room, ts]).map(|_| ())
    }

    /// Keeps an emergency; false when that message was already logged.
    fn add_emergency(&self, room: &str, msg: &str, ts: i64, v: &Verdict) -> R<bool> {
        Ok(self.0.execute("INSERT OR IGNORE INTO emergencies(room,msg,ts,reason,quote) VALUES(?1,?2,?3,?4,?5)",
            params![room, msg, ts, v.reason, v.quote])? > 0)
    }

    /// The reason of the room's newest unhandled emergency from the last 24 hours.
    pub(crate) fn open_emergency(&self, room: &str, now: i64) -> R<Option<String>> {
        self.0.query_row("SELECT reason FROM emergencies WHERE room=?1 AND handled=0 AND ts>?2 ORDER BY ts DESC LIMIT 1",
            params![room, now - OPEN_MS], |r| r.get(0)).optional()
    }

    fn handle_room(&self, room: &str) -> R<usize> {
        self.0.execute("UPDATE emergencies SET handled=1 WHERE room=?1 AND handled=0", [room])
    }

    /// Marks one emergency handled; its room, or None when there is no such emergency.
    fn handle_one(&self, id: i64) -> R<Option<String>> {
        let room: Option<String> = self.0.query_row("SELECT room FROM emergencies WHERE id=?1", [id], |r| r.get(0)).optional()?;
        if room.is_some() { self.0.execute("UPDATE emergencies SET handled=1 WHERE id=?1", [id])?; }
        Ok(room)
    }

    /// The log, newest first, each under the chat id the apps use.
    fn emergencies(&self) -> R<Vec<Logged>> {
        type Row = (i64, String, String, String, i64, String, String, bool);
        let rows: Vec<Row> = self.0.prepare(
            "SELECT e.id, e.room, r.name, r.pf, e.ts, e.reason, e.quote, e.handled FROM emergencies e JOIN rooms r ON r.id=e.room
             WHERE r.hidden=0 ORDER BY e.ts DESC, e.id DESC LIMIT ?1")?
            .query_map([LIST], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)))?
            .collect::<R<_>>()?;
        rows.into_iter().map(|(id, room, name, pf, ts, reason, quote, handled)| {
            Ok(Logged { id, chat: self.chat_id_of(&room)?.0, name, pf, ts, reason, quote, handled })
        }).collect()
    }
}

fn short_id(user: &str) -> String { user.trim_start_matches('@').split(':').next().unwrap_or(user).to_string() }

fn clip(s: &str, max: usize) -> String {
    let s = s.replace('\n', " ");
    let s = s.trim();
    if s.chars().count() <= max { s.to_string() } else { s.chars().take(max - 1).collect::<String>() + "…" }
}

fn when(ts: i64) -> String {
    Local.timestamp_millis_opt(ts).single().map(|t| t.format("%a %d %b %H:%M").to_string()).unwrap_or_default()
}

/// What the model reads: the chat, then its last messages, the unrated ones marked NEW.
fn prompt(w: &Window, now: i64) -> String {
    let new: Vec<&str> = w.new_lines(now).iter().map(|l| l.id.as_str()).collect();
    let mut out = format!("Chat: {} ({})\n", w.name, if w.group { "group" } else { "one-to-one" });
    for l in &w.lines {
        let mark = if new.contains(&l.id.as_str()) { "NEW " } else { "" };
        out.push_str(&format!("{mark}[{}] {}: {}\n", when(l.ts), l.who, clip(&l.text, MAX_TEXT)));
    }
    out
}

/// The first balanced {...} in a reply (models wrap JSON in prose or code fences).
fn first_object(text: &str) -> Option<&str> {
    let start = text.find('{')?;
    let (mut depth, mut in_str, mut esc) = (0usize, false, false);
    for (i, c) in text[start..].char_indices() {
        if in_str {
            match c { _ if esc => esc = false, '\\' => esc = true, '"' => in_str = false, _ => {} }
            continue;
        }
        match c {
            '"' => in_str = true,
            '{' => depth += 1,
            '}' => { depth -= 1; if depth == 0 { return Some(&text[start..=start + i]) } }
            _ => {}
        }
    }
    None
}

/// Reads the model's answer leniently; None when it holds no verdict.
fn parse_verdict(text: &str) -> Option<Verdict> {
    let v: Value = serde_json::from_str(first_object(text)?).ok()?;
    let emergency = match &v["emergency"] {
        Value::Bool(b) => *b,
        Value::String(s) => matches!(s.trim().to_lowercase().as_str(), "true" | "yes"),
        _ => return None,
    };
    let s = |k: &str| v[k].as_str().unwrap_or_default().to_string();
    Some(Verdict { emergency, reason: clip(&s("reason"), MAX_REASON), quote: clip(&s("quote"), MAX_QUOTE) })
}

/// The answer's text: Ollama's own shape, or the OpenAI chat shape.
fn reply_text(v: &Value, local: bool) -> Option<&str> {
    if local { v["message"]["content"].as_str() } else { v["choices"][0]["message"]["content"].as_str() }
}

/// One non-streaming question to the saved model.
async fn ask_model(conf: &Conf, user: &str) -> Result<String, String> {
    let http = reqwest::Client::builder().timeout(LIMIT).build().map_err(|e| e.to_string())?;
    let msgs = json!([{ "role": "system", "content": SYSTEM }, { "role": "user", "content": user }]);
    let local = conf.is_local();
    let req = if local {
        http.post(format!("{}/api/chat", conf.url)).json(&json!({ "model": conf.model, "stream": false, "format": "json",
            "keep_alive": "30m", "messages": msgs, "options": { "num_ctx": 2048, "temperature": 0 } }))
    } else {
        // No temperature: newer models refuse it (Anthropic answers 400), see ai.rs.
        authed(http.post(format!("{}/chat/completions", conf.url)), conf).json(&json!({ "model": conf.model, "stream": false, "messages": msgs }))
    };
    let res = req.send().await.map_err(|e| format!("{}: {}", conf.name(), e.without_url()))?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|e| format!("{}: {}", conf.name(), e.without_url()))?;
    if !status.is_success() {
        return Err(format!("{} answered {status}: {}", conf.name(), v["error"]["message"].as_str().or(v["error"].as_str()).unwrap_or("")));
    }
    reply_text(&v, local).map(str::to_string).ok_or_else(|| format!("{} sent no answer", conf.name()))
}

/// Logs a new emergency, shows the flag in every open app and pushes it to the phone.
fn raise(app: &App, room: &str, msg: &Line, v: &Verdict) {
    match app.store().add_emergency(room, &msg.id, msg.ts, v) {
        Ok(true) => {}
        Ok(false) => return,
        Err(e) => return tracing::error!("emergency log: {e}"),
    }
    tracing::info!("emergency in {room}: {}", v.reason);
    let chat = app.store().chat(room, &app.signer).ok().flatten();
    let Some(chat) = chat else { return };
    let (id, title) = (chat.id.clone(), format!("Emergency: {}", chat.name));
    app.emit(Event::Chat { chat });
    let body = if v.reason.is_empty() { v.quote.as_str() } else { v.reason.as_str() };
    crate::push::notify_emergency(app, &id, &msg.id, &title, body);
}

/// Rates one chat's new messages. A failed try leaves them unrated (tried next tick) up to MAX_FAILS times.
async fn rate(app: &App, conf: &Conf, room: &str, now: i64, fails: &mut HashMap<String, u32>) -> R<()> {
    let w = app.store().em_window(room)?;
    let Some(w) = w else { return Ok(()) };
    let newest = w.lines.iter().map(|l| l.ts).max().unwrap_or(now);
    let Some(last_new) = w.new_lines(now).last().map(|l| (*l).clone()) else { return app.store().set_em_rated(room, newest) };
    match ask_model(conf, &prompt(&w, now)).await.and_then(|t| parse_verdict(&t).ok_or_else(|| format!("no verdict in {t:.200}"))) {
        Ok(v) => {
            fails.remove(room);
            app.store().set_em_rated(room, newest)?;
            if v.emergency { raise(app, room, &last_new, &v) }
        }
        Err(e) => {
            tracing::warn!("emergency check {room}: {e}");
            let n = fails.entry(room.to_string()).or_insert(0);
            *n += 1;
            if *n >= MAX_FAILS { fails.remove(room); app.store().set_em_rated(room, newest)?; }
        }
    }
    Ok(())
}

/// Rates new messages as they arrive.
pub async fn run(app: Arc<App>) {
    let mut fails = HashMap::new();
    loop {
        tokio::time::sleep(TICK).await;
        let now = crate::when::now_ms();
        let due = match app.store().em_due(now) { Ok(d) => d, Err(e) => { tracing::error!("{e}"); continue } };
        if due.is_empty() { continue }
        let conf = crate::ai_model::load(&app);
        // Nothing to ask yet: leave the messages unrated until a model is set up.
        if conf.missing_key() || conf.model.trim().is_empty() || conf.url.is_empty() { continue }
        for room in due {
            if let Err(e) = rate(&app, &conf, &room, now, &mut fails).await { tracing::error!("emergency check {room}: {e}") }
        }
    }
}

/// `GET /v1/emergencies`: the log, newest 100.
async fn list(State(app): State<Arc<App>>) -> Res<Json<Vec<Logged>>> {
    app.store().emergencies().map(Json).map_err(internal)
}

fn emit_chat(app: &App, room: &str) -> Res<()> {
    let chat = app.store().chat(room, &app.signer).map_err(internal)?;
    if let Some(chat) = chat { app.emit(Event::Chat { chat }) }
    Ok(())
}

/// `POST /v1/chats/{id}/handled`: every open emergency of the chat (all its rooms) is handled.
async fn handle_chat(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<StatusCode> {
    {
        let store = app.store();
        if !store.has_room(&id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
        for (room, _) in store.family(&id, false).map_err(internal)? { store.handle_room(&room).map_err(internal)?; }
    }
    emit_chat(&app, &id)?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /v1/emergencies/{id}/handled`: one emergency is handled.
async fn handle_one(State(app): State<Arc<App>>, Path(id): Path<i64>) -> Res<StatusCode> {
    let room = app.store().handle_one(id).map_err(internal)?;
    let Some(room) = room else { return Err((StatusCode::NOT_FOUND, "No such emergency".into())) };
    emit_chat(&app, &room)?;
    Ok(StatusCode::NO_CONTENT)
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/emergencies", get(list))
        .route("/v1/emergencies/{id}/handled", post(handle_one))
        .route("/v1/chats/{id}/handled", post(handle_chat))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::Signer;

    const NOW: i64 = 1_000_000_000_000;

    fn store() -> Store {
        let s = Store::open(":memory:").unwrap();
        s.0.execute_batch(&format!("INSERT INTO rooms(id,name,pf,grp,last_ts) VALUES('!a','Anna','wa',0,3),('!b','Ben','wa',0,2),('!off','Off','wa',0,1);
            UPDATE rooms SET ai_off=1 WHERE id='!off';
            INSERT INTO rooms(id,name,pf,grp,hidden) VALUES('!h','Hid','wa',0,1);
            INSERT INTO messages(id,room,ts,sender,me,body) VALUES
              ('a0','!a',{old},'@x:h',0,'ancient'),('a1','!a',{t1},'@me:h',1,'how are you'),('a2','!a',{t2},'@x:h',0,'dad fell, call me now'),
              ('b1','!b',{old},'@y:h',0,'old history only'),
              ('o1','!off',{t2},'@z:h',0,'help'),('h1','!h',{t2},'@z:h',0,'help');
            INSERT INTO messages(id,room,ts,sender,me,body,content) VALUES('b2','!b',{t2},'@bot:h',0,'bridge note','{{\"msgtype\":\"m.notice\"}}');",
            old = NOW - FRESH_MS - 1, t1 = NOW - 60_000, t2 = NOW - 30_000)).unwrap();
        s
    }

    #[test]
    fn rates_only_fresh_unrated_incoming_messages_of_readable_chats() {
        let s = store();
        assert_eq!(s.em_due(NOW).unwrap(), vec!["!a".to_string()], "not AI-off, hidden, notices or old history");
        let w = s.em_window("!a").unwrap().unwrap();
        assert_eq!(w.lines.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(), vec!["a0", "a1", "a2"]);
        assert_eq!(w.new_lines(NOW).iter().map(|l| l.id.as_str()).collect::<Vec<_>>(), vec!["a2"], "old and own are context");
        let p = prompt(&w, NOW);
        assert!(p.contains("Chat: Anna (one-to-one)") && p.contains("] You: how are you") && p.contains("NEW [") && p.contains("x: dad fell"));
        assert_eq!(p.matches("NEW ").count(), 1);
        s.set_em_rated("!a", NOW - 30_000).unwrap();
        assert!(s.em_due(NOW).unwrap().is_empty(), "each message is rated once");
        s.set_em_rated("!a", 5).unwrap();
        assert!(s.em_due(NOW).unwrap().is_empty(), "the cursor never moves back");
        assert!(s.em_window("!off").unwrap().is_none());
        assert_eq!(s.ai_off_rooms().unwrap(), vec!["!off".to_string()]);
    }

    #[test]
    fn reads_verdicts_leniently() {
        let v = parse_verdict(r#"{"emergency": true, "reason": "Her father fell.", "quote": "dad fell, call me now"}"#).unwrap();
        assert_eq!(v, Verdict { emergency: true, reason: "Her father fell.".into(), quote: "dad fell, call me now".into() });
        let fenced = "Sure:\n```json\n{\"emergency\": \"false\", \"reason\": \"Plans {for} Friday\", \"quote\": \"x\"}\n```";
        assert_eq!(parse_verdict(fenced).unwrap().reason, "Plans {for} Friday");
        assert!(!parse_verdict(fenced).unwrap().emergency);
        assert!(parse_verdict("no json here").is_none());
        assert!(parse_verdict(r#"{"reason": "missing the answer"}"#).is_none());
        let long = format!(r#"{{"emergency": true, "reason": "r", "quote": "{}"}}"#, "q".repeat(300));
        assert_eq!(parse_verdict(&long).unwrap().quote.chars().count(), MAX_QUOTE);
        assert_eq!(reply_text(&json!({"message": {"content": "{}"}}), true), Some("{}"));
        assert_eq!(reply_text(&json!({"choices": [{"message": {"content": "ok"}}]}), false), Some("ok"));
    }

    #[test]
    fn an_emergency_flags_its_chat_until_handled_or_a_day_old() {
        let s = store();
        let sig = Signer::new(&["k".repeat(24)]);
        let v = Verdict { emergency: true, reason: "Her father fell.".into(), quote: "dad fell".into() };
        assert!(s.add_emergency("!a", "a2", crate::when::now_ms() - 1000, &v).unwrap());
        assert!(!s.add_emergency("!a", "a2", crate::when::now_ms(), &v).unwrap(), "one row per message");
        let c = s.chat("!a", &sig).unwrap().unwrap();
        assert_eq!((c.flag.as_deref(), c.em_reason.as_deref()), (Some("em"), Some("Her father fell.")));
        let j = serde_json::to_value(&c).unwrap();
        assert_eq!((j["flag"].as_str(), j["emReason"].as_str()), (Some("em"), Some("Her father fell.")));
        assert!(j.get("aiOff").is_none(), "false switches are left out");
        let off = serde_json::to_value(s.chat("!off", &sig).unwrap().unwrap()).unwrap();
        assert_eq!(off["aiOff"], true);
        let log = s.emergencies().unwrap();
        assert_eq!((log.len(), log[0].chat.as_str(), log[0].name.as_str(), log[0].handled), (1, "!a", "Anna", false));
        assert_eq!(s.open_emergency("!a", crate::when::now_ms() + OPEN_MS).unwrap(), None, "a day later it no longer flags");
        assert_eq!(s.handle_one(log[0].id).unwrap().as_deref(), Some("!a"));
        assert!(s.handle_one(999).unwrap().is_none());
        assert!(s.chat("!a", &sig).unwrap().unwrap().flag.is_none());
        assert!(s.emergencies().unwrap()[0].handled, "kept in the log");
        s.add_emergency("!a", "a1", crate::when::now_ms(), &v).unwrap();
        assert_eq!(s.handle_room("!a").unwrap(), 1);
    }

    #[test]
    fn a_merged_chat_carries_any_rooms_switches_and_emergency() {
        let base = |id: &str| crate::model::Chat { id: id.into(), name: id.into(), pf: "wa".into(), photo: None, group: false, prio: 0,
            time: String::new(), unread: 0, peer: None, muted: false, archived: false, msgs: vec![], pfs: vec![], rooms: vec![],
            ai_off: false, dnd_pass: false, no_receipts: false, flag: None, em_reason: None };
        let second = crate::model::Chat { pf: "ig".into(), dnd_pass: true, flag: Some("em".into()), em_reason: Some("r".into()), ..base("!ig") };
        let c = crate::merge::merge(vec![base("!wa"), second]).unwrap();
        assert!(c.dnd_pass && !c.ai_off);
        assert_eq!((c.flag.as_deref(), c.em_reason.as_deref()), (Some("em"), Some("r")));
    }
}
