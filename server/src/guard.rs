//! Send guard: before the owner sends a message to someone they marked "be aware" (trust = careful), the app asks
//! `POST /v1/chats/{id}/guard` whether the draft is safe to send. A fast local look for personal data and money
//! talk (guard_check.rs) runs first; then, when the AI is set up and the chat is not AI-off, the model reads the
//! chat's last messages with the draft and holds it only if sending could hurt the owner. Without the AI, or when
//! it fails, only what the local look found holds the draft. The draft is never logged or stored.

use crate::App;
use crate::api::{Res, bad, internal};
use crate::emergency::ask_model;
use crate::guard_check::{Hit, MAX_DRAFT, Verdict, hits_verdict, parse_guard, prefilter};
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use std::sync::Arc;

/// Messages of the chat the model sees before the draft.
const WINDOW: i64 = 10;
const MAX_LINE: usize = 400;

const SYSTEM: &str = "You protect the owner while they talk to someone they marked as a possible scammer. Hold the draft \
only if sending it could hurt the owner: personal data, money, codes, links/logins, insults or threats they may regret. \
Ordinary chat is fine — do not be clingy. If you hold, explain why in one short sentence and offer a safer version that \
keeps the owner's intent (or null). Answer only with JSON: {\"hold\": true|false, \"why\": \"one short sentence\", \
\"kinds\": [any of \"personal\", \"money\", \"insult\", \"link\", \"other\"], \"safer\": \"text\" or null}. \
personal = phone, address, ID or passport, bank or card numbers, passwords, one-time codes, exact location, photos of \
documents; money = sending money, gift cards, crypto, investing, paying fees; insult = insults, threats, slurs, things \
the owner may regret; link = clicking, installing or logging in somewhere the other person sent. Write `why` and \
`safer` in the language of the draft.";

/// The chat as the model sees it: its name and last messages, oldest first ("Owner" or "Them").
struct Context { name: String, lines: Vec<(bool, String)> }

impl Store {
    /// None when the chat is unknown or AI-off.
    fn guard_context(&self, room: &str) -> R<Option<Context>> {
        let name: Option<String> = self.0.query_row("SELECT name FROM rooms WHERE id=?1 AND hidden=0 AND ai_off=0", [room], |r| r.get(0)).optional()?;
        let Some(name) = name else { return Ok(None) };
        let mut lines: Vec<(bool, String)> = self.0.prepare(
            "SELECT me, body FROM messages WHERE room=?1 AND deleted=0 AND sched=0 AND body<>'' ORDER BY ts DESC LIMIT ?2",
        )?.query_map(params![room, WINDOW], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        lines.reverse();
        Ok(Some(Context { name, lines }))
    }
}

fn clip(s: &str, max: usize) -> String {
    let s = s.replace('\n', " ");
    let s = s.trim();
    if s.chars().count() <= max { s.to_string() } else { s.chars().take(max - 1).collect::<String>() + "…" }
}

fn prompt(c: &Context, draft: &str, hits: &[Hit]) -> String {
    let mut out = format!("Chat with: {} (marked as a possible scammer)\nLast messages:\n", c.name);
    for (me, t) in &c.lines { out.push_str(&format!("{}: {}\n", if *me { "Owner" } else { "Them" }, clip(t, MAX_LINE))) }
    if !hits.is_empty() {
        let found: Vec<&str> = hits.iter().map(|h| h.what).collect();
        out.push_str(&format!("A quick local scan of the draft found: {}\n", found.join(", ")));
    }
    out.push_str(&format!("The owner's draft (not sent yet):\n<<<\n{draft}\n>>>\n"));
    out
}

/// Asks the model; Ok(None) when the AI is not set up or the chat is AI-off. No lock is held while it thinks.
async fn ask(app: &App, room: &str, draft: &str, hits: &[Hit]) -> Result<Option<Verdict>, String> {
    let ctx = app.store().guard_context(room).map_err(|e| e.to_string())?;
    let Some(ctx) = ctx else { return Ok(None) };
    let conf = crate::ai_model::load(app);
    if !conf.ready() { return Ok(None) }
    let answer = ask_model(&conf, SYSTEM, &prompt(&ctx, draft, hits)).await?;
    parse_guard(&answer).map(Some).ok_or_else(|| "no decision in the answer".into())
}

#[derive(Deserialize)]
struct GuardBody { text: String }

/// `POST /v1/chats/{id}/guard`: {"text"} -> {"hold", "why", "kinds", "safer"}.
async fn guard(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<GuardBody>) -> Res<Json<Verdict>> {
    if !app.store().has_room(&id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    let n = b.text.chars().count();
    if b.text.trim().is_empty() || n > MAX_DRAFT { return Err(bad("Write 1 to 4000 characters")) }
    let hits = prefilter(&b.text);
    match ask(&app, &id, &b.text, &hits).await {
        Ok(Some(v)) => Ok(Json(v)),
        Ok(None) => Ok(Json(hits_verdict(&hits))),
        Err(e) => { tracing::warn!("send guard {id}: {e}"); Ok(Json(hits_verdict(&hits))) }
    }
}

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/chats/{id}/guard", post(guard)) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_last_messages_of_readable_chats() {
        let s = Store::open(":memory:").unwrap();
        s.0.execute_batch("INSERT INTO rooms(id,name,pf,grp,peer) VALUES('!a','Max','wa',0,'@whatsapp_1:h'),('!off','B','wa',0,'@whatsapp_2:h');
            UPDATE rooms SET ai_off=1 WHERE id='!off';
            INSERT INTO messages(id,room,ts,sender,me,body) VALUES('a','!a',1,'@whatsapp_1:h',0,'send me the code'),('b','!a',2,'@me:h',1,'which code?');").unwrap();
        assert!(s.guard_context("!off").unwrap().is_none());
        let c = s.guard_context("!a").unwrap().unwrap();
        assert_eq!(c.lines, vec![(false, "send me the code".to_string()), (true, "which code?".to_string())]);
        let p = prompt(&c, "it is 123456", &prefilter("it is 123456"));
        assert!(p.contains("Them: send me the code\nOwner: which code?") && p.contains("found: a number that looks like a code"));
    }
}
