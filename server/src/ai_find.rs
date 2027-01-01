//! Finding messages for a question by its words and the people it names, and the line that tells the owner what was read.

use crate::ai_context::{Budget, Clock, Line, WHO, Want};
use crate::ai_match::words;
use crate::store::{R, Store};
use std::collections::HashSet;

/// Messages before and after one found by its words, so it can be understood.
const NEAR: i64 = 3;

impl Store {
    /// Accounts whose name holds one of the words ("anna" in "Anna Levi"), for "what did Anna say?".
    fn ai_people_named(&self, words: &[String]) -> R<Vec<String>> {
        let all: Vec<(String, String)> = self.0.prepare(&format!("SELECT DISTINCT mb.user, {WHO} FROM members mb
            LEFT JOIN accounts a ON a.user=mb.user LEFT JOIN people p ON p.id=a.person LEFT JOIN known k ON k.user=mb.user"))?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        Ok(all.into_iter().filter(|(_, n)| crate::ai_match::tokens(n).iter().any(|t| words.contains(t))).map(|(u, _)| u).take(20).collect())
    }
}

/// `?1,?2,…` for an IN list.
pub(crate) fn marks(n: usize) -> String { (1..=n).map(|i| format!("?{i}")).collect::<Vec<_>>().join(",") }

/// Search patterns for a word. SQLite ignores case only for English letters, so other words are also tried with a
/// capital; long ones lose their ending, which changes with grammar in Russian.
fn patterns(word: &str) -> Vec<String> {
    if word.is_ascii() { return vec![format!("%{word}%")] }
    let n = word.chars().count();
    let stem: String = word.chars().take(if n >= 6 { n - 2 } else { n }).collect();
    let mut rest = stem.chars();
    let capital: String = rest.next().map(|c| c.to_uppercase().chain(rest).collect()).unwrap_or_default();
    if capital == stem { vec![format!("%{stem}%")] } else { vec![format!("%{stem}%"), format!("%{capital}%")] }
}

/// Messages with the question's words, or from people it names, newest first, some with the messages next to them.
pub(crate) fn hits(store: &Store, w: &Want, b: &Budget) -> R<Vec<Line>> {
    let ws = words(w.question);
    if ws.is_empty() { return Ok(Vec::new()) }
    let args: Vec<String> = ws.iter().flat_map(|x| patterns(x)).collect();
    let cond = (1..=args.len()).map(|i| format!("m.body LIKE ?{i}")).collect::<Vec<_>>().join(" OR ");
    let mut found = store.ai_lines(&cond, &args, w.since, "DESC", b.hits)?;
    let people = store.ai_people_named(&ws)?;
    if !people.is_empty() { found.extend(store.ai_lines(&format!("m.me=0 AND m.sender IN ({})", marks(people.len())), &people, w.since, "DESC", b.hits)?) }
    let mut near = Vec::new();
    for l in found.iter().take(b.around) {
        let at = [l.room.clone()];
        near.extend(store.ai_lines(&format!("m.room=?1 AND m.ts<{}", l.ts), &at, w.since, "DESC", NEAR)?);
        near.extend(store.ai_lines(&format!("m.room=?1 AND m.ts>{}", l.ts), &at, w.since, "ASC", NEAR)?);
    }
    found.extend(near);
    Ok(found)
}

/// What the owner is told was read: "Read 84 messages in Judo Team, 3 Dec to 24 Dec".
pub(crate) fn read_note(lines: &[Line], names: &[String], clock: Clock) -> String {
    let (Some(a), Some(z)) = (lines.iter().map(|l| l.ts).min(), lines.iter().map(|l| l.ts).max()) else {
        return if names.is_empty() { "Found no messages to read".into() } else { format!("Found no messages to read in {}", names.join(", ")) };
    };
    let day = |ms| clock.at(ms).format("%-d %b").to_string();
    let chats = lines.iter().map(|l| &l.room).collect::<HashSet<_>>().len();
    let place = if names.is_empty() { format!("{chats} chat{}", if chats == 1 { "" } else { "s" }) } else { names.join(", ") };
    let span = if day(a) == day(z) { day(a) } else { format!("{} to {}", day(a), day(z)) };
    format!("Read {} message{} in {place}, {span}", lines.len(), if lines.len() == 1 { "" } else { "s" })
}
