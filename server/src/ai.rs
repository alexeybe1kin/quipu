//! Ask AI: questions about the owner's own messages, answered by the model chosen in Settings > AI (see
//! ai_model.rs): Ollama on this computer by default, so the messages never leave it, or a model API the owner
//! connected, which then receives the messages picked for each question. social-core picks them (chats
//! named in it, messages with its words, else the latest), and streams the answer over the event socket.
//! Chats the owner switched AI off for are skipped (the app sends them, and the server keeps its own list).

use crate::App;
use crate::ai_model::Conf;
use crate::api::{Res, bad};
use crate::model::Event;
use crate::store::{R, Store};
use axum::extract::State;
use axum::routing::post;
use axum::{Json, Router};
use chrono::{Local, TimeZone};
use rusqlite::params_from_iter;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

const MAX_QUESTION: usize = 500;
const MAX_TURNS: usize = 8;

/// How much of the owner's messages a question may carry.
struct Budget {
    context: usize,      // characters in all
    body: usize,         // characters per message
    per_chat: i64,       // messages from a chat named in the question
    hits: i64,           // messages with the question's words
    overview: usize,     // newest chats listed, each with who spoke last and how many are unread
    overview_text: usize,
    unread_chats: usize, // unread chats whose latest messages are added in full
    unread_msgs: i64,
}
/// A small model on a plain processor reads about 24 tokens a second (Hebrew takes more tokens than English),
/// so the context stays near 1,500 tokens: about a minute before the answer starts.
const LOCAL: Budget = Budget { context: 3_500, body: 160, per_chat: 15, hits: 15, overview: 12, overview_text: 80, unread_chats: 3, unread_msgs: 4 };
/// A cloud model reads fast and holds far more. The owner picks how much (Settings > AI): small is about
/// 10,000 tokens, medium about 30,000, large about 100,000.
const SMALL: Budget = Budget { context: 40_000, body: 600, per_chat: 60, hits: 60, overview: 30, overview_text: 120, unread_chats: 8, unread_msgs: 12 };
const MEDIUM: Budget = Budget { context: 120_000, body: 600, per_chat: 150, hits: 150, overview: 80, overview_text: 120, unread_chats: 15, unread_msgs: 20 };
const LARGE: Budget = Budget { context: 400_000, body: 800, per_chat: 400, hits: 400, overview: 200, overview_text: 150, unread_chats: 30, unread_msgs: 40 };
/// The fill query fetches about one message per this many characters of budget left.
const FILL_CHARS_PER_ROW: usize = 40;
const DAY_MS: i64 = 86_400_000;

/// The budget for the saved choice: Ollama on this computer always gets the small local one.
fn budget(conf: &Conf) -> &'static Budget {
    if conf.is_local() { return &LOCAL }
    match conf.size.as_str() { "small" => &SMALL, "large" => &LARGE, _ => &MEDIUM }
}

/// The oldest message time Ask AI may read (0 = everything).
fn since(days: u32, now_ms: i64) -> i64 { if days == 0 { 0 } else { now_ms - days as i64 * DAY_MS } }

/// One sentence for the model about how far back it can read.
fn range_sentence(days: u32) -> String {
    match days {
        0 => "You can read messages from all time.".into(),
        1 => "You can read messages from the last 24 hours.".into(),
        365 => "You can read messages from the last year.".into(),
        d => format!("You can read messages from the last {d} days."),
    }
}
/// Keeps the model loaded between questions (loading it again takes several seconds).
const KEEP_LOADED: &str = "30m";
/// A slow computer may need a while for a long answer.
const ANSWER_LIMIT: Duration = Duration::from_secs(300);
const STOP: &[&str] = &["the", "and", "for", "what", "who", "did", "does", "about", "with", "from", "that", "this",
    "have", "has", "was", "were", "are", "you", "your", "any", "tell", "said", "say", "when", "where", "how", "why",
    "messages", "message", "chat", "chats", "today", "yesterday", "last", "waiting", "wait", "answer", "reply",
    "people", "anyone", "someone", "anything", "ask", "asked", "need", "needs", "catch", "plans", "plan", "week",
    "there", "they", "them", "into", "some"];

#[derive(Deserialize, Serialize, Clone)]
struct Turn { role: String, content: String }

#[derive(Deserialize)]
struct Ask { question: String, #[serde(default)] history: Vec<Turn>, #[serde(default)] skip: Vec<String> }

#[derive(Serialize)]
struct Started { id: String }

struct Line { room: String, chat: String, pf: String, group: bool, ts: i64, who: String, text: String }

impl Store {
    fn ai_lines(&self, sql_where: &str, args: &[String], since: i64, limit: i64) -> R<Vec<Line>> {
        let sql = format!(
            "SELECT m.room, r.name, r.pf, r.grp, m.ts, m.me, m.sender, m.body, coalesce(mb.name, '')
             FROM messages m JOIN rooms r ON r.id=m.room LEFT JOIN members mb ON mb.room=m.room AND mb.user=m.sender
             WHERE r.hidden=0 AND m.deleted=0 AND m.sched=0 AND m.body<>'' AND m.ts>={since} AND ({sql_where})
             ORDER BY m.ts DESC LIMIT {limit}");
        self.0.prepare(&sql)?.query_map(params_from_iter(args.iter()), |r| {
            let me: bool = r.get(5)?;
            let sender: String = r.get(6)?;
            let name: String = r.get(8)?;
            Ok(Line { room: r.get(0)?, chat: r.get(1)?, pf: r.get(2)?, group: r.get(3)?, ts: r.get(4)?,
                who: if me { "You".into() } else if name.is_empty() { short_id(&sender) } else { name },
                text: r.get(7)? })
        })?.collect()
    }

    /// The newest chats with their last message, and which of them have unread messages from others.
    fn ai_overview(&self, skip: &HashSet<String>, b: &Budget, since: i64) -> R<(String, Vec<String>)> {
        let sql = format!("SELECT r.id, r.name, r.pf, r.grp, r.unread, r.muted, m.ts, m.me, m.sender, m.body, coalesce(mb.name, '')
            FROM rooms r JOIN messages m ON m.id = (SELECT id FROM messages WHERE room=r.id AND deleted=0 AND sched=0 AND body<>'' ORDER BY ts DESC LIMIT 1)
            LEFT JOIN members mb ON mb.room=r.id AND mb.user=m.sender
            WHERE r.hidden=0 AND r.archived=0 AND m.ts>={since} ORDER BY m.ts DESC LIMIT {}", b.overview + skip.len());
        type Row = (String, String, String, bool, i64, bool, i64, bool, String, String, String);
        let rows: Vec<Row> = self.0.prepare(&sql)?.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?,
            r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?)))?.collect::<R<_>>()?;
        let mut out = String::from("Your newest chats (newest first):\n");
        let mut unread_rooms = Vec::new();
        for (id, name, pf, group, unread, muted, ts, me, sender, body, who) in rows.into_iter().filter(|r| !skip.contains(&r.0)).take(b.overview) {
            let who = if me { "You".to_string() } else if who.is_empty() { short_id(&sender) } else { who };
            let text: String = body.replace('\n', " ").chars().take(b.overview_text).collect();
            let note = if unread > 0 { format!(", {unread} unread{}", if muted { ", muted" } else { "" }) } else { String::new() };
            out.push_str(&format!("- {name} ({}{}{note}). Last: {who}, {}: {text}\n", app_name(&pf), if group { " group" } else { "" }, when(ts)));
            if unread > 0 && !muted && !me { unread_rooms.push(id) }
        }
        Ok((out, unread_rooms))
    }

    /// Visible chats with a message since `since`: (id, name), newest first (the daily recap's chat names).
    pub(crate) fn recap_rooms(&self, since: i64) -> R<Vec<(String, String)>> {
        self.0.prepare("SELECT r.id, r.name FROM rooms r WHERE r.hidden=0 AND EXISTS (SELECT 1 FROM messages m \
            WHERE m.room=r.id AND m.ts>=?1 AND m.deleted=0) ORDER BY r.last_ts DESC")?
            .query_map([since], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
    }

    fn ai_rooms_named_in(&self, question: &str) -> R<Vec<String>> {
        let q = question.to_lowercase();
        let rooms: Vec<(String, String)> = self.0.prepare("SELECT id, name FROM rooms WHERE hidden=0")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        Ok(rooms.into_iter().filter(|(_, n)| n.chars().count() >= 3 && q.contains(&n.to_lowercase())).map(|(id, _)| id).take(2).collect())
    }
}

fn app_name(pf: &str) -> &'static str { match pf { "wa" => "WhatsApp", "ig" => "Instagram", _ => "Matrix" } }

fn when(ts: i64) -> String {
    Local.timestamp_millis_opt(ts).single().map(|t| t.format("%a %d %b %H:%M").to_string()).unwrap_or_default()
}

fn short_id(user: &str) -> String { user.trim_start_matches('@').split(':').next().unwrap_or(user).to_string() }

/// The words worth searching for (3+ letters, not filler), at most six.
fn words(question: &str) -> Vec<String> {
    question.split(|c: char| !c.is_alphanumeric()).map(str::to_lowercase)
        .filter(|w| w.chars().count() >= 3 && !STOP.contains(&w.as_str())).take(6).collect()
}

/// An overview of the newest chats, then the messages that fit the question (chats named in it, messages
/// with its words, the latest of unread chats), then the newest messages in the range to fill what is left,
/// grouped by chat, oldest first, within the budget's characters. Only messages since `since` are read.
fn context(store: &Store, question: &str, skip: &HashSet<String>, b: &Budget, since: i64) -> R<String> {
    let (mut out, unread) = store.ai_overview(skip, b, since)?;
    let mut lines = Vec::new();
    for room in store.ai_rooms_named_in(question)? {
        if !skip.contains(&room) { lines.extend(store.ai_lines("m.room=?1", &[room], since, b.per_chat)?) }
    }
    let ws = words(question);
    if !ws.is_empty() {
        let cond = (1..=ws.len()).map(|i| format!("lower(m.body) LIKE ?{i}")).collect::<Vec<_>>().join(" OR ");
        let args: Vec<String> = ws.iter().map(|w| format!("%{w}%")).collect();
        lines.extend(store.ai_lines(&cond, &args, since, b.hits)?);
    }
    for room in unread.into_iter().take(b.unread_chats) { lines.extend(store.ai_lines("m.room=?1", &[room], since, b.unread_msgs)?) }
    // Fill: the newest messages in the range from every chat the AI may read (ai_lines leaves hidden chats out).
    let rows = (b.context.saturating_sub(out.len()) / FILL_CHARS_PER_ROW) as i64;
    if rows > 0 {
        let skipped: Vec<String> = skip.iter().cloned().collect();
        let cond = if skipped.is_empty() { "1=1".to_string() }
            else { format!("m.room NOT IN ({})", (1..=skipped.len()).map(|i| format!("?{i}")).collect::<Vec<_>>().join(",")) };
        lines.extend(store.ai_lines(&cond, &skipped, since, rows)?);
    }
    out.push_str("\nMessages:\n");
    let room = b.context.saturating_sub(out.len());
    out.push_str(&render(pick(lines, skip, b, room), b));
    Ok(out)
}

/// The owner's messages since `since` (newest chats overview, unread chats, then the newest messages), within the
/// chosen model's budget, leaving out chats with AI off. Used by the daily recap (recap.rs).
pub(crate) fn recent(store: &Store, conf: &Conf, since: i64) -> R<String> {
    let skip: HashSet<String> = store.ai_off_rooms()?.into_iter().collect();
    context(store, "", &skip, budget(conf), since)
}

fn header(l: &Line) -> String { format!("\n## {} ({}{})\n", l.chat, app_name(&l.pf), if l.group { ", group" } else { "" }) }

fn row(l: &Line, b: &Budget) -> String {
    let text: String = l.text.replace('\n', " ").chars().take(b.body).collect();
    format!("[{}] {}: {text}\n", when(l.ts), l.who)
}

/// Keeps lines in priority order (targeted first, then the fill) while they fit in `room` characters,
/// leaving out duplicates and chats with AI off.
fn pick(lines: Vec<Line>, skip: &HashSet<String>, b: &Budget, room: usize) -> Vec<Line> {
    let mut seen = HashSet::new();
    let mut chats = HashSet::new();
    let mut used = 0;
    let mut kept = Vec::new();
    for l in lines {
        let k = (l.room.clone(), l.ts, l.text.clone());
        if skip.contains(&l.room) || seen.contains(&k) { continue }
        let cost = row(&l, b).len() + if chats.contains(&l.room) { 0 } else { header(&l).len() };
        if used + cost > room { continue }
        used += cost;
        seen.insert(k);
        chats.insert(l.room.clone());
        kept.push(l);
    }
    kept
}

/// The kept lines grouped by chat, oldest first within a chat.
fn render(mut lines: Vec<Line>, b: &Budget) -> String {
    lines.sort_by(|x, y| x.room.cmp(&y.room).then(x.ts.cmp(&y.ts)));
    let mut out = String::new();
    let mut last_room = "";
    for l in &lines {
        if l.room != last_room { out.push_str(&header(l)) }
        out.push_str(&row(l, b));
        last_room = &l.room;
    }
    out
}

fn system_prompt(messages: &str, days: u32) -> String {
    let today = Local::now().format("%A %d %B %Y, %H:%M");
    let msgs = if messages.is_empty() { "(none)" } else { messages };
    format!("You are the assistant inside Quipu, the owner's messaging app. Answer the owner's questions about their \
        messages using only what is below. A chat whose last message is not from \"You\" and has unread messages is \
        waiting for the owner. Be short and plain. Name the chat and the person when it helps. If the \
        answer is not in these messages, say you cannot see it in the messages you were given. Answer in the language \
        of the question. {} Now is {today}.\n\n{msgs}", range_sentence(days))
}

/// POST /v1/ai/ask with `{ question, history?, skip? }`: answers `{ id }` at once; the answer then streams as
/// `ai` events with that id (`text` pieces, then `done`, or `error`).
async fn ask(State(app): State<Arc<App>>, Json(b): Json<Ask>) -> Res<Json<Started>> {
    let question = b.question.trim().to_string();
    if question.is_empty() || question.chars().count() > MAX_QUESTION { return Err(bad("Ask in up to 500 characters")) }
    let mut skip: HashSet<String> = b.skip.into_iter().collect();
    skip.extend(app.store().ai_off_rooms().map_err(crate::api::internal)?); // the server's own list, too
    let conf = crate::ai_model::load(&app);
    let from = since(conf.days, crate::when::now_ms());
    let msgs = context(&app.store(), &question, &skip, budget(&conf), from).map_err(crate::api::internal)?;
    let mut convo = vec![json!({ "role": "system", "content": system_prompt(&msgs, conf.days) })];
    let turns = b.history.iter().filter(|t| t.role == "user" || t.role == "assistant").collect::<Vec<_>>();
    for t in turns.iter().skip(turns.len().saturating_sub(MAX_TURNS)) {
        convo.push(json!({ "role": t.role, "content": t.content.chars().take(2_000).collect::<String>() }));
    }
    convo.push(json!({ "role": "user", "content": question }));
    let id = format!("ai-{}", crate::when::now_ms());
    tokio::spawn(stream(app.clone(), id.clone(), conf, convo));
    Ok(Json(Started { id }))
}

fn send(app: &App, id: &str, text: Option<String>, done: bool, error: Option<&str>) {
    app.emit(Event::Ai { id: id.to_string(), text, done, error: error.map(str::to_string) });
}

/// Ollama's own API streams one JSON object per line; every other provider streams OpenAI-style
/// server-sent events (`data: {...}` lines ending with `data: [DONE]`).
async fn stream(app: Arc<App>, id: String, conf: Conf, convo: Vec<Value>) {
    let http = reqwest::Client::builder().timeout(ANSWER_LIMIT).build().expect("HTTP client");
    let local = conf.is_local();
    let name = conf.name();
    let req = if local {
        http.post(format!("{}/api/chat", conf.url)).json(&json!({ "model": conf.model, "stream": true, "keep_alive": KEEP_LOADED,
            "messages": convo, "options": { "num_ctx": 4096, "temperature": 0.3 } }))
    } else {
        crate::ai_model::authed(http.post(format!("{}/chat/completions", conf.url)), &conf)
            // No temperature: newer models refuse it (Anthropic answers 400), and the provider's default is fine.
            .json(&json!({ "model": conf.model, "stream": true, "messages": convo }))
    };
    let mut res = match req.send().await {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            let status = r.status().as_u16();
            let detail = provider_message(&r.text().await.unwrap_or_default());
            tracing::warn!("ai: {name} answered {status}: {detail}");
            let why = if local { "The AI model isn't installed on this computer".to_string() }
                else if status == 400 && !detail.is_empty() { format!("{name} refused the question: {detail}") }
                else { crate::ai_model::refusal(status, &name) };
            return send(&app, &id, None, true, Some(&why));
        }
        Err(e) => {
            tracing::warn!("ai: {}", e.without_url());
            let why = if local { "The AI isn't running on this computer. Start Ollama and try again".to_string() } else { format!("Couldn't reach {name}. Check the address and your connection") };
            return send(&app, &id, None, true, Some(&why));
        }
    };
    let mut buf = Vec::new();
    loop {
        match res.chunk().await {
            Ok(Some(bytes)) => {
                buf.extend_from_slice(&bytes);
                while let Some(nl) = buf.iter().position(|&c| c == b'\n') {
                    let line: Vec<u8> = buf.drain(..=nl).collect();
                    match piece(&line, local) {
                        Piece::Text(t) => send(&app, &id, Some(t), false, None),
                        Piece::Done => return send(&app, &id, None, true, None),
                        Piece::Skip => {}
                    }
                }
            }
            Ok(None) => return send(&app, &id, None, true, None),
            Err(e) => {
                tracing::warn!("ai stream: {}", e.without_url());
                return send(&app, &id, None, true, Some("The answer stopped. Try again"));
            }
        }
    }
}

/// The provider's own reason for an error (OpenAI and Anthropic both send `error.message`), kept short.
fn provider_message(body: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let m = v["error"]["message"].as_str().map(str::to_string).unwrap_or_else(|| body.trim().to_string());
    m.chars().take(200).collect()
}

#[derive(Debug, PartialEq)]
enum Piece { Text(String), Done, Skip }

/// One line of a streamed answer.
fn piece(line: &[u8], local: bool) -> Piece {
    let line = String::from_utf8_lossy(line);
    let line = line.trim();
    if local {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return Piece::Skip };
        let text = v["message"]["content"].as_str().unwrap_or("");
        if !text.is_empty() { return Piece::Text(text.into()) }
        return if v["done"].as_bool() == Some(true) { Piece::Done } else { Piece::Skip };
    }
    let Some(data) = line.strip_prefix("data:") else { return Piece::Skip };
    let data = data.trim();
    if data == "[DONE]" { return Piece::Done }
    let Ok(v) = serde_json::from_str::<Value>(data) else { return Piece::Skip };
    match v["choices"][0]["delta"]["content"].as_str() {
        Some(t) if !t.is_empty() => Piece::Text(t.into()),
        _ => Piece::Skip,
    }
}

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/ai/ask", post(ask)) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn question_words_skip_filler() {
        assert_eq!(words("What did Anna say about the trip to Eilat?"), vec!["anna", "trip", "eilat"]);
        assert!(words("what did you say").is_empty());
    }

    #[test]
    fn size_and_range_set_what_is_read() {
        let conf = |provider: &str, size: &str| Conf { provider: provider.into(), url: String::new(), model: "m".into(),
            key: String::new(), days: 7, size: size.into() };
        assert_eq!(budget(&conf("groq", "small")).context, 40_000);
        assert_eq!(budget(&conf("groq", "medium")).context, 120_000);
        assert_eq!(budget(&conf("groq", "large")).context, 400_000);
        assert_eq!(budget(&conf("ollama", "large")).context, LOCAL.context, "Ollama stays small");
        assert_eq!(since(0, 10 * DAY_MS), 0, "everything");
        assert_eq!(since(7, 10 * DAY_MS), 3 * DAY_MS);
        assert!(system_prompt("", 7).contains("from the last 7 days"));
        assert!(system_prompt("", 0).contains("from all time"));
    }

    #[test]
    fn reads_the_range_and_never_the_skipped_chats() {
        let now = 100 * DAY_MS;
        let s = Store::open(":memory:").unwrap();
        s.0.execute_batch(&format!("INSERT INTO rooms(id,name,pf,grp) VALUES('!a','Anna','wa',0),('!b','Ben','wa',0),('!off','Off','wa',0);
            INSERT INTO rooms(id,name,pf,grp,hidden) VALUES('!h','Hid','wa',0,1);
            INSERT INTO messages(id,room,ts,sender,me,body) VALUES
              ('1','!a',{old},'@x:h',0,'old news'),('2','!a',{w1},'@x:h',0,'monday plan'),('3','!b',{w2},'@y:h',0,'tuesday lunch'),
              ('4','!off',{w2},'@z:h',0,'private thing'),('5','!h',{w2},'@z:h',0,'hidden thing');",
            old = now - 40 * DAY_MS, w1 = now - 3 * DAY_MS, w2 = now - DAY_MS)).unwrap();
        let skip: HashSet<String> = ["!off".to_string()].into();
        let week = context(&s, "what happened this week", &skip, &MEDIUM, since(7, now)).unwrap();
        assert!(week.contains("monday plan") && week.contains("tuesday lunch"), "the fill reads the whole week:\n{week}");
        assert!(!week.contains("old news"), "older than the range");
        assert!(!week.contains("private") && !week.contains("hidden thing"), "AI-off and hidden chats are never read");
        let all = context(&s, "what happened", &skip, &MEDIUM, since(0, now)).unwrap();
        assert!(all.contains("old news") && !all.contains("private"));
        let tiny = Budget { context: all.find("Messages:").unwrap() + 60, ..MEDIUM };
        assert!(context(&s, "news", &skip, &tiny, 0).unwrap().len() <= tiny.context, "stays within the budget");
    }

    #[test]
    fn reads_both_stream_kinds() {
        assert_eq!(piece(br#"{"message":{"content":"Hi"},"done":false}"#, true), Piece::Text("Hi".into()));
        assert_eq!(piece(br#"{"message":{"content":""},"done":true}"#, true), Piece::Done);
        assert_eq!(piece(b"data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\r\n", false), Piece::Text("Hi".into()));
        assert_eq!(piece(b"data: [DONE]\n", false), Piece::Done);
        assert_eq!(piece(b": keep-alive\n", false), Piece::Skip);
        assert_eq!(piece(b"data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}", false), Piece::Skip);
    }
}
