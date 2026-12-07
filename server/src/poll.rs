//! Polls (MSC3381, which the WhatsApp bridge uses with `network.extev_polls: true`): reading a poll and its
//! votes, and the event the owner's vote is sent as.

use crate::model::{Poll, PollOpt};
use serde_json::{Value, json};
use std::collections::HashMap;

pub const START: &str = "org.matrix.msc3381.poll.start";
pub const RESPONSE: &str = "org.matrix.msc3381.poll.response";
const TEXT: &str = "org.matrix.msc1767.text";

/// Text of an extensible-event field: plain `org.matrix.msc1767.text`, or the newer `m.text` list.
fn text(v: &Value) -> String {
    v[TEXT].as_str().or_else(|| v["body"].as_str()).or_else(|| v["m.text"][0]["body"].as_str()).unwrap_or_default().to_string()
}

/// The question of a poll's content (from a poll.start event), if it is one.
pub fn question(content: &Value) -> Option<String> {
    content.get(START).map(|p| text(&p["question"]))
}

/// The answer ids of a poll.response event's content.
pub fn answers(content: &Value) -> Vec<String> {
    content[RESPONSE]["answers"].as_array().into_iter().flatten().filter_map(|a| a.as_str().map(str::to_string)).collect()
}

/// One voter's latest answers, whether the voter is the owner, and their name.
pub type Vote = (Vec<String>, bool, String);

/// The poll as the app shows it, with who chose each option (the owner first, as "You").
pub fn view(content: &Value, votes: &[Vote]) -> Option<Poll> {
    let p = content.get(START)?;
    let mut counts: HashMap<&str, (i64, bool, Vec<String>)> = HashMap::new();
    for (ans, me, name) in votes {
        for a in ans {
            let e = counts.entry(a.as_str()).or_default();
            e.0 += 1;
            e.1 |= *me;
            if *me { e.2.insert(0, "You".into()) } else { e.2.push(name.clone()) }
        }
    }
    let opts = p["answers"].as_array().into_iter().flatten().filter_map(|a| {
        let id = a["id"].as_str()?;
        let (n, me, who) = counts.remove(id).unwrap_or_default();
        Some(PollOpt { id: id.to_string(), t: text(a), n, me, who })
    }).collect();
    let voters = votes.iter().filter(|(a, _, _)| !a.is_empty()).count() as i64;
    Some(Poll { q: text(&p["question"]), opts, multi: p["max_selections"].as_i64().unwrap_or(1) > 1, voters, old: false })
}

/// What the bridge sent for a poll before real polls were on ("Q", "1. A", "2. B" on their own lines, then "(This message is a poll...)").
const FALLBACK_END: &str = "(This message is a poll. Please open WhatsApp to vote.)";

pub fn from_fallback(body: &str) -> Option<Poll> {
    let rest = body.trim_end().strip_suffix(FALLBACK_END)?;
    let mut lines = rest.split('\n').map(str::trim).filter(|l| !l.is_empty());
    let q = lines.next()?.to_string();
    let opts: Vec<PollOpt> = lines.enumerate().map(|(i, l)| {
        let t = l.split_once(". ").filter(|(n, _)| n.parse::<u32>().is_ok()).map_or(l, |(_, t)| t);
        PollOpt { id: format!("old{i}"), t: t.to_string(), n: 0, me: false, who: vec![] }
    }).collect();
    (!opts.is_empty()).then_some(Poll { q, opts, multi: false, voters: 0, old: true })
}

/// The owner's vote; an empty list takes the vote back.
pub fn response(poll: &str, answers: &[String]) -> Value {
    json!({ "m.relates_to": { "rel_type": "m.reference", "event_id": poll }, RESPONSE: { "answers": answers } })
}

/* ---------- Creating a poll (the attach menu) ---------- */

const MAX_QUESTION: usize = 255;
const MAX_OPTION: usize = 100;
/// WhatsApp's limit.
const MAX_OPTIONS: usize = 12;

/// The question and options as they will be sent: trimmed, empty options dropped. An error says what to fix.
pub fn checked(q: &str, opts: &[String]) -> Result<(String, Vec<String>), &'static str> {
    let q = q.trim();
    if q.is_empty() { return Err("Write a question") }
    if q.chars().count() > MAX_QUESTION { return Err("The question is too long") }
    let opts: Vec<String> = opts.iter().map(|o| o.trim().to_string()).filter(|o| !o.is_empty()).collect();
    if opts.len() < 2 { return Err("Add at least two options") }
    if opts.len() > MAX_OPTIONS { return Err("A poll can have up to 12 options") }
    if opts.iter().any(|o| o.chars().count() > MAX_OPTION) { return Err("An option is too long") }
    if opts.iter().enumerate().any(|(i, o)| opts[..i].contains(o)) { return Err("Two options are the same") }
    Ok((q.to_string(), opts))
}

/// A new poll's content. `multi` lets people pick several options; the plain text is for apps without polls.
pub fn start(q: &str, opts: &[String], multi: bool) -> Value {
    let answers: Vec<Value> = opts.iter().enumerate().map(|(i, o)| json!({ "id": format!("o{}", i + 1), TEXT: o })).collect();
    let plain = std::iter::once(q.to_string()).chain(opts.iter().enumerate().map(|(i, o)| format!("{}. {o}", i + 1))).collect::<Vec<_>>().join("\n");
    json!({ START: { "kind": "org.matrix.msc3381.poll.disclosed", "max_selections": if multi { opts.len() } else { 1 },
        "question": { TEXT: q }, "answers": answers }, TEXT: plain })
}

#[derive(serde::Deserialize)]
struct NewPoll { q: String, opts: Vec<String>, #[serde(default)] multi: bool, pf: Option<String> }

/// `POST /v1/chats/{id}/poll {q, opts, multi, pf}`: sends a poll into the chat.
async fn create(axum::extract::State(app): axum::extract::State<std::sync::Arc<crate::App>>, axum::extract::Path(id): axum::extract::Path<String>,
                axum::Json(b): axum::Json<NewPoll>) -> crate::api::Res<axum::Json<crate::model::Message>> {
    use crate::api::{bad, internal, upstream};
    if !app.store().has_room(&id).map_err(internal)? { return Err((axum::http::StatusCode::NOT_FOUND, "No such chat".into())) }
    let (q, opts) = checked(&b.q, &b.opts).map_err(bad)?;
    let room = app.store().room_on(&id, b.pf.as_deref()).map_err(internal)?;
    let content = start(&q, &opts, b.multi);
    let event = app.mx.send(&room, START, &content).await.map_err(upstream)?;
    let mut stored = content;
    stored["body"] = format!("Poll: {q}").into(); // the chat list's line, as for polls that arrive
    let mut m = app.record_sent(&room, &event, &stored)?;
    if room != id || b.pf.is_some() { m.pf = app.store().chat_id_of(&room).map_err(internal)?.1.or(m.pf) }
    Ok(axum::Json(m))
}

pub fn routes() -> axum::Router<std::sync::Arc<crate::App>> {
    axum::Router::new().route("/v1/chats/{id}/poll", axum::routing::post(create))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_poll_reads_back_as_the_same_poll() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let (q, opts) = checked("  Lunch? ", &s(&["Pizza", " ", "Sushi "])).unwrap();
        assert_eq!((q.as_str(), opts.clone()), ("Lunch?", s(&["Pizza", "Sushi"])));
        let c = start(&q, &opts, false);
        let p = view(&c, &[]).unwrap();
        assert_eq!((p.q.as_str(), p.opts.len(), p.opts[1].t.as_str(), p.opts[1].id.as_str(), p.multi), ("Lunch?", 2, "Sushi", "o2", false));
        assert!(view(&start(&q, &opts, true), &[]).unwrap().multi);
        assert_eq!(c[TEXT], "Lunch?\n1. Pizza\n2. Sushi");
        assert_eq!(checked("", &s(&["a", "b"])), Err("Write a question"));
        assert_eq!(checked("q", &s(&["a", ""])), Err("Add at least two options"));
        assert_eq!(checked("q", &s(&["a", "a"])), Err("Two options are the same"));
        assert!(checked("q", &(0..13).map(|i| i.to_string()).collect::<Vec<_>>()).is_err());
    }

    #[test]
    fn reads_polls_and_counts_votes() {
        let c = json!({ START: { "question": { TEXT: "Lunch?" }, "max_selections": 1,
            "answers": [{ "id": "a", TEXT: "Pizza" }, { "id": "b", "m.text": [{ "body": "Sushi" }] }] } });
        assert_eq!(question(&c).as_deref(), Some("Lunch?"));
        let v = |a: &[&str], me: bool, n: &str| (a.iter().map(|x| x.to_string()).collect(), me, n.to_string());
        let p = view(&c, &[v(&["a"], false, "Maya"), v(&["a"], true, "me"), v(&[], false, "Omer")]).unwrap();
        assert_eq!((p.opts[0].n, p.opts[0].me, p.opts[1].t.as_str(), p.voters, p.multi), (2, true, "Sushi", 2, false));
        assert_eq!(p.opts[0].who, vec!["You".to_string(), "Maya".to_string()]);
        assert_eq!(answers(&response("$p", &["b".into()])), vec!["b".to_string()]);
        let old = from_fallback("Oo\n\n1. Yes\n\n2. No\n\n\n(This message is a poll. Please open WhatsApp to vote.)").unwrap();
        assert_eq!((old.q.as_str(), old.opts[1].t.as_str(), old.old), ("Oo", "No", true));
        assert!(from_fallback("just text").is_none());
    }
}
