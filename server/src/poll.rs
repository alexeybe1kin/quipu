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

#[cfg(test)]
mod tests {
    use super::*;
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
