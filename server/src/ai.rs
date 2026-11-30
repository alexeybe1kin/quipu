//! Ask AI: questions about the owner's own messages, answered by a model running on this computer
//! (Ollama), so the messages never leave it. social-core picks the messages that fit the question (chats
//! named in it, messages with its words, else the latest), and streams the answer over the event socket.
//! Chats the owner switched AI off for are skipped (the app sends them).

use crate::App;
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
/// A small model on a plain processor reads about 24 tokens a second (Hebrew takes more tokens than English),
/// so the context stays near 1,500 tokens: about a minute before the answer starts.
const MAX_CONTEXT: usize = 3_500;
const MAX_BODY: usize = 160;
const PER_CHAT: i64 = 15;
const HITS: i64 = 15;
/// The overview: the newest chats, each with who spoke last and how many are unread.
const OVERVIEW: usize = 12;
const OVERVIEW_TEXT: usize = 80;
/// Unread chats whose latest messages are added in full.
const UNREAD_CHATS: usize = 3;
const UNREAD_MSGS: i64 = 4;
/// Keeps the model loaded between questions (loading it again takes several seconds).
const KEEP_LOADED: &str = "30m";
/// A slow computer may need a while for a long answer.
const ANSWER_LIMIT: Duration = Duration::from_secs(300);
const STOP: &[&str] = &["the", "and", "for", "what", "who", "did", "does", "about", "with", "from", "that", "this",
    "have", "has", "was", "were", "are", "you", "your", "any", "tell", "said", "say", "when", "where", "how", "why",
    "messages", "message", "chat", "chats", "today", "yesterday", "last", "waiting", "wait", "answer", "reply",
    "people", "anyone", "someone", "anything", "ask", "asked", "need", "needs", "catch", "plans", "plan", "week",
    "there", "they", "them", "into", "some"];

fn ollama_url() -> String { std::env::var("QUIPU_AI_URL").unwrap_or_else(|_| "http://127.0.0.1:11434".into()) }
fn model() -> String { std::env::var("QUIPU_AI_MODEL").unwrap_or_else(|_| "qwen2.5:3b".into()) }

#[derive(Deserialize, Serialize, Clone)]
struct Turn { role: String, content: String }

#[derive(Deserialize)]
struct Ask { question: String, #[serde(default)] history: Vec<Turn>, #[serde(default)] skip: Vec<String> }

#[derive(Serialize)]
struct Started { id: String }

struct Line { room: String, chat: String, pf: String, group: bool, ts: i64, who: String, text: String }

impl Store {
    fn ai_lines(&self, sql_where: &str, args: &[String], limit: i64) -> R<Vec<Line>> {
        let sql = format!(
            "SELECT m.room, r.name, r.pf, r.grp, m.ts, m.me, m.sender, m.body, coalesce(mb.name, '')
             FROM messages m JOIN rooms r ON r.id=m.room LEFT JOIN members mb ON mb.room=m.room AND mb.user=m.sender
             WHERE r.hidden=0 AND m.deleted=0 AND m.sched=0 AND m.body<>'' AND ({sql_where})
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
    fn ai_overview(&self, skip: &HashSet<String>) -> R<(String, Vec<String>)> {
        let sql = format!("SELECT r.id, r.name, r.pf, r.grp, r.unread, r.muted, m.ts, m.me, m.sender, m.body, coalesce(mb.name, '')
            FROM rooms r JOIN messages m ON m.id = (SELECT id FROM messages WHERE room=r.id AND deleted=0 AND sched=0 AND body<>'' ORDER BY ts DESC LIMIT 1)
            LEFT JOIN members mb ON mb.room=r.id AND mb.user=m.sender
            WHERE r.hidden=0 AND r.archived=0 ORDER BY m.ts DESC LIMIT {}", OVERVIEW + skip.len());
        type Row = (String, String, String, bool, i64, bool, i64, bool, String, String, String);
        let rows: Vec<Row> = self.0.prepare(&sql)?.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?,
            r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?)))?.collect::<R<_>>()?;
        let mut out = String::from("Your newest chats (newest first):\n");
        let mut unread_rooms = Vec::new();
        for (id, name, pf, group, unread, muted, ts, me, sender, body, who) in rows.into_iter().filter(|r| !skip.contains(&r.0)).take(OVERVIEW) {
            let who = if me { "You".to_string() } else if who.is_empty() { short_id(&sender) } else { who };
            let text: String = body.replace('\n', " ").chars().take(OVERVIEW_TEXT).collect();
            let note = if unread > 0 { format!(", {unread} unread{}", if muted { ", muted" } else { "" }) } else { String::new() };
            out.push_str(&format!("- {name} ({}{}{note}). Last: {who}, {}: {text}\n", app_name(&pf), if group { " group" } else { "" }, when(ts)));
            if unread > 0 && !muted && !me { unread_rooms.push(id) }
        }
        Ok((out, unread_rooms))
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
/// with its words, the latest of unread chats), grouped by chat, oldest first, within MAX_CONTEXT characters.
fn context(store: &Store, question: &str, skip: &HashSet<String>) -> R<String> {
    let (mut out, unread) = store.ai_overview(skip)?;
    let mut lines = Vec::new();
    for room in store.ai_rooms_named_in(question)? {
        if !skip.contains(&room) { lines.extend(store.ai_lines("m.room=?1", &[room], PER_CHAT)?) }
    }
    let ws = words(question);
    if !ws.is_empty() {
        let cond = (1..=ws.len()).map(|i| format!("lower(m.body) LIKE ?{i}")).collect::<Vec<_>>().join(" OR ");
        let args: Vec<String> = ws.iter().map(|w| format!("%{w}%")).collect();
        lines.extend(store.ai_lines(&cond, &args, HITS)?);
    }
    for room in unread.into_iter().take(UNREAD_CHATS) { lines.extend(store.ai_lines("m.room=?1", &[room], UNREAD_MSGS)?) }

    let mut seen = HashSet::new();
    lines.retain(|l| !skip.contains(&l.room) && seen.insert((l.room.clone(), l.ts, l.text.clone())));
    lines.sort_by(|a, b| a.room.cmp(&b.room).then(a.ts.cmp(&b.ts)));
    out.push_str("\nMessages:\n");
    let mut last_room = String::new();
    for l in &lines {
        let mut part = String::new();
        if l.room != last_room {
            part.push_str(&format!("\n## {} ({}{})\n", l.chat, app_name(&l.pf), if l.group { ", group" } else { "" }));
        }
        let text: String = l.text.replace('\n', " ").chars().take(MAX_BODY).collect();
        part.push_str(&format!("[{}] {}: {text}\n", when(l.ts), l.who));
        if out.len() + part.len() > MAX_CONTEXT { break }
        out.push_str(&part);
        last_room = l.room.clone();
    }
    Ok(out)
}

fn system_prompt(messages: &str) -> String {
    let today = Local::now().format("%A %d %B %Y, %H:%M");
    let msgs = if messages.is_empty() { "(none)" } else { messages };
    format!("You are the assistant inside Quipu, the owner's messaging app. Answer the owner's questions about their \
        messages using only what is below. A chat whose last message is not from \"You\" and has unread messages is \
        waiting for the owner. Be short and plain. Name the chat and the person when it helps. If the \
        answer is not in these messages, say you cannot see it in the messages you were given. Answer in the language \
        of the question. Now is {today}.\n\n{msgs}")
}

/// POST /v1/ai/ask with `{ question, history?, skip? }`: answers `{ id }` at once; the answer then streams as
/// `ai` events with that id (`text` pieces, then `done`, or `error`).
async fn ask(State(app): State<Arc<App>>, Json(b): Json<Ask>) -> Res<Json<Started>> {
    let question = b.question.trim().to_string();
    if question.is_empty() || question.chars().count() > MAX_QUESTION { return Err(bad("Ask in up to 500 characters")) }
    let skip: HashSet<String> = b.skip.into_iter().collect();
    let msgs = context(&app.store(), &question, &skip).map_err(crate::api::internal)?;
    let mut convo = vec![json!({ "role": "system", "content": system_prompt(&msgs) })];
    let turns = b.history.iter().filter(|t| t.role == "user" || t.role == "assistant").collect::<Vec<_>>();
    for t in turns.iter().skip(turns.len().saturating_sub(MAX_TURNS)) {
        convo.push(json!({ "role": t.role, "content": t.content.chars().take(2_000).collect::<String>() }));
    }
    convo.push(json!({ "role": "user", "content": question }));
    let id = format!("ai-{}", crate::when::now_ms());
    tokio::spawn(stream(app.clone(), id.clone(), convo));
    Ok(Json(Started { id }))
}

fn send(app: &App, id: &str, text: Option<String>, done: bool, error: Option<&str>) {
    app.emit(Event::Ai { id: id.to_string(), text, done, error: error.map(str::to_string) });
}

async fn stream(app: Arc<App>, id: String, convo: Vec<Value>) {
    let http = reqwest::Client::builder().timeout(ANSWER_LIMIT).build().expect("HTTP client");
    let body = json!({ "model": model(), "stream": true, "keep_alive": KEEP_LOADED, "messages": convo,
        "options": { "num_ctx": 4096, "temperature": 0.3 } });
    let mut res = match http.post(format!("{}/api/chat", ollama_url())).json(&body).send().await {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            tracing::warn!("ai: model answered {}", r.status());
            return send(&app, &id, None, true, Some("The AI model isn't installed on this computer"));
        }
        Err(e) => {
            tracing::warn!("ai: {}", e.without_url());
            return send(&app, &id, None, true, Some("The AI isn't running on this computer. Start Ollama and try again"));
        }
    };
    let mut buf = Vec::new();
    loop {
        match res.chunk().await {
            Ok(Some(bytes)) => {
                buf.extend_from_slice(&bytes);
                while let Some(nl) = buf.iter().position(|&c| c == b'\n') {
                    let line: Vec<u8> = buf.drain(..=nl).collect();
                    let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue };
                    let text = v["message"]["content"].as_str().unwrap_or("");
                    if !text.is_empty() { send(&app, &id, Some(text.to_string()), false, None) }
                    if v["done"].as_bool() == Some(true) { return send(&app, &id, None, true, None) }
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

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/ai/ask", post(ask)) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn question_words_skip_filler() {
        assert_eq!(words("What did Anna say about the trip to Eilat?"), vec!["anna", "trip", "eilat"]);
        assert!(words("what did you say").is_empty());
    }
}
