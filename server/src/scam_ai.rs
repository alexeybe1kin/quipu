//! The scam check's AI pass: when the AI is set up (Settings > AI) and the chat is not AI-off, the model reads a
//! short fact sheet about a new person's chat (who, which app, how long ago it started, who wrote how much, their
//! first messages, the links they sent, what the photo search found, the rule signs already found) and judges it
//! for any kind of scam. Its score and signs are merged into the rule check (scam_signs::merge_ai).

use crate::App;
use crate::emergency::{ask_model, first_object};
use crate::scam_signs::{Check, PhotoState, Sign};
use crate::store::{R, Store};
use rusqlite::{OptionalExtension, params};
use serde_json::Value;

const FIRST_MSGS: i64 = 20;
const MAX_LINKS: usize = 8;
const MAX_SIGNS: usize = 6;
const MAX_TITLE: usize = 60;
const MAX_DETAIL: usize = 200;

const SYSTEM: &str = "You check whether a new contact who wrote to the owner may be a scammer. You get a fact sheet \
about the chat. Judge it for any kind of scam: romance or catfish, crypto or investment, fake jobs or paid tasks, \
phishing links, sextortion, fake support or bank staff, requests for money or gift cards, moving the chat to another \
app, pressure or urgency, asking for codes, passwords or personal data. An ordinary hello from a real person is low \
risk; do not invent problems. Answer only with JSON: {\"score\": 0-100, \"signs\": [{\"t\": \"short title\", \
\"d\": \"one sentence\", \"w\": weight 1-40}]}. Give at most 6 signs, none when nothing is suspicious.";

/// What the model reads about one chat.
pub(crate) struct Facts {
    name: String,
    pf: String,
    started: Option<i64>,
    theirs: i64,
    mine: i64,
    first: Vec<(i64, String)>,
    /// How the chat began, both sides, as the model reads it.
    talk: String,
}

impl Store {
    /// The chat's facts; None for groups, unknown chats and chats with AI off.
    pub(crate) fn scam_facts(&self, room: &str) -> R<Option<Facts>> {
        let head: Option<(String, String)> = self.0.query_row(
            "SELECT name, pf FROM rooms WHERE id=?1 AND hidden=0 AND grp=0 AND ai_off=0", [room], |r| Ok((r.get(0)?, r.get(1)?)),
        ).optional()?;
        let Some((name, pf)) = head else { return Ok(None) };
        let (theirs, mine, started): (Option<i64>, Option<i64>, Option<i64>) = self.0.query_row(
            "SELECT sum(me=0), sum(me=1 AND sched=0), min(ts) FROM messages WHERE room=?1 AND deleted=0 AND sched=0", [room],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let first = self.0.prepare("SELECT ts, body FROM messages WHERE room=?1 AND me=0 AND deleted=0 AND body<>'' ORDER BY ts LIMIT ?2")?
            .query_map(params![room, FIRST_MSGS], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        let talk = crate::ai_context::beginning(self, room, FIRST_MSGS, self.owner_clock(None, crate::when::now_ms())?)?;
        Ok(Some(Facts { name, pf, started, theirs: theirs.unwrap_or(0), mine: mine.unwrap_or(0), first, talk }))
    }
}

fn clip(s: &str, max: usize) -> String {
    let s = s.replace('\n', " ");
    let s = s.trim();
    if s.chars().count() <= max { s.to_string() } else { s.chars().take(max - 1).collect::<String>() + "…" }
}

/// "5 min ago", "3 h ago", "2 days ago".
fn ago(now: i64, ts: i64) -> String {
    let min = (now - ts).max(0) / 60_000;
    if min < 60 { format!("{min} min ago") } else if min < 48 * 60 { format!("{} h ago", min / 60) } else { format!("{} days ago", min / 1440) }
}

fn app_name(pf: &str) -> &str {
    match pf { "wa" => "WhatsApp", "ig" => "Instagram", "tg" => "Telegram", "tt" => "TikTok", "fb" => "Facebook Messenger",
        "sig" | "signal" => "Signal", "x" | "tw" => "X (Twitter)", other => other }
}

/// Links in their messages, as written.
fn links(first: &[(i64, String)]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (_, t) in first {
        for w in t.split_whitespace() {
            let lw = w.to_lowercase();
            let is_link = ["http://", "https://", "www.", "t.me/", "bit.ly/", "wa.me/"].iter().any(|p| lw.starts_with(p));
            if is_link && out.len() < MAX_LINKS && !out.iter().any(|o| o == w) { out.push(clip(w, 120)) }
        }
    }
    out
}

fn photo_line(c: &Check) -> String {
    match c.photo {
        PhotoState::None => "No profile photo.".into(),
        PhotoState::NoKey => "Photo not searched (no search key).".into(),
        PhotoState::Failed => "Photo search failed.".into(),
        PhotoState::Searched => {
            let full = c.sources.iter().filter(|s| s.full).count();
            let mut sites: Vec<&str> = c.sources.iter().map(|s| s.site.as_str()).collect();
            sites.dedup();
            let mut out = format!("Photo search: the same photo on {full} pages, {} pages in all", c.sources.len());
            if !sites.is_empty() { out.push_str(&format!(" ({})", sites.into_iter().take(6).collect::<Vec<_>>().join(", "))) }
            if let Some(g) = &c.guess { out.push_str(&format!("; Google's guess: {g}")) }
            if !c.entities.is_empty() { out.push_str(&format!("; related: {}", c.entities.join(", "))) }
            out.push('.');
            out
        }
    }
}

/// The fact sheet the model reads.
pub(crate) fn fact_sheet(f: &Facts, c: &Check, now: i64) -> String {
    let mut out = format!("Contact's display name: {}\nApp: {}\n", f.name, app_name(&f.pf));
    if let Some(s) = f.started { out.push_str(&format!("Chat started: {}\n", ago(now, s))) }
    out.push_str(&format!("Messages: they sent {}, the owner sent {}\n", f.theirs, f.mine));
    out.push_str(&format!("{}\n", photo_line(c)));
    let links = links(&f.first);
    if !links.is_empty() { out.push_str(&format!("Links they sent: {}\n", links.join(" "))) }
    if !c.signs.is_empty() {
        let signs: Vec<String> = c.signs.iter().map(|s| format!("{} ({})", s.t, s.w)).collect();
        out.push_str(&format!("Warning signs the rules found: {}\n", signs.join("; ")));
    }
    out.push_str(&format!("How the chat began (\"Me\" is the owner):\n{}", f.talk));
    out
}

fn number(v: &Value) -> Option<f64> {
    match v { Value::Number(n) => n.as_f64(), Value::String(s) => s.trim().parse().ok(), _ => None }
}

/// Reads the model's judgement leniently; None when it holds no score.
pub(crate) fn parse_judgement(text: &str) -> Option<(u32, Vec<Sign>)> {
    let v: Value = serde_json::from_str(first_object(text)?).ok()?;
    let score = number(&v["score"])?.clamp(0.0, 100.0).round() as u32;
    let signs = v["signs"].as_array().into_iter().flatten().filter_map(|s| {
        let t = clip(s["t"].as_str().or(s["title"].as_str())?, MAX_TITLE);
        if t.is_empty() { return None }
        let d = clip(s["d"].as_str().or(s["detail"].as_str()).unwrap_or(""), MAX_DETAIL);
        let w = number(&s["w"]).or(number(&s["weight"])).unwrap_or(10.0).clamp(1.0, 40.0).round() as u32;
        Some(Sign { t, d, w })
    }).take(MAX_SIGNS).collect();
    Some((score, signs))
}

/// Asks the model about one chat. Ok(None) when the AI is not set up or the chat is AI-off.
/// The store is only locked for the reads, never while the model thinks.
pub(crate) async fn judge_ai(app: &App, room: &str, check: &Check, now: i64) -> Result<Option<(u32, Vec<Sign>)>, String> {
    let facts = app.store().scam_facts(room).map_err(|e| e.to_string())?;
    let Some(facts) = facts else { return Ok(None) };
    let conf = crate::ai_model::load(app);
    if !conf.ready() { return Ok(None) }
    let answer = ask_model(&conf, SYSTEM, &fact_sheet(&facts, check, now)).await?;
    parse_judgement(&answer).map(Some).ok_or_else(|| "no judgement in the answer".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scam_signs::judge;

    #[test]
    fn builds_a_fact_sheet_and_skips_ai_off_chats() {
        let s = Store::open(":memory:").unwrap();
        s.0.execute_batch("INSERT INTO rooms(id,name,pf,grp,peer) VALUES('!a','Anna','wa',0,'@whatsapp_1:h'),('!off','B','wa',0,'@whatsapp_2:h');
            UPDATE rooms SET ai_off=1 WHERE id='!off';
            INSERT INTO messages(id,room,ts,sender,me,body) VALUES('a','!a',0,'@whatsapp_1:h',0,'hi, see https://bit.ly/x'),
              ('b','!a',3600000,'@whatsapp_1:h',0,'invest with me'),('c','!a',3700000,'@me:h',1,'who is this?');").unwrap();
        assert!(s.scam_facts("!off").unwrap().is_none());
        let f = s.scam_facts("!a").unwrap().unwrap();
        assert_eq!((f.theirs, f.mine, f.started, f.first.len()), (2, 1, Some(0), 2));
        let c = judge(&["invest with me".to_string()], PhotoState::None, None, 1);
        let sheet = fact_sheet(&f, &c, 2 * 3600 * 1000);
        assert!(sheet.contains("Anna") && sheet.contains("WhatsApp") && sheet.contains("Chat started: 2 h ago"));
        assert!(sheet.contains("they sent 2, the owner sent 1"));
        assert!(sheet.contains("Links they sent: https://bit.ly/x"));
        assert!(sheet.contains("No profile photo") && sheet.contains(": invest with me\n") && sheet.contains(" Me: who is this?"));
    }

    #[test]
    fn reads_judgements_leniently() {
        let (score, signs) = parse_judgement("Sure:\n```json\n{\"score\": \"72\", \"signs\": [{\"t\": \"Crypto pitch\", \"d\": \"Asks to invest.\", \"w\": 90}, {\"d\": \"no title\"}]}\n```").unwrap();
        assert_eq!((score, signs.len(), signs[0].w), (72, 1, 40));
        assert_eq!(parse_judgement("{\"score\": 140}").unwrap().0, 100);
        assert!(parse_judgement("no idea").is_none());
        assert!(parse_judgement("{\"signs\": []}").is_none());
    }
}
