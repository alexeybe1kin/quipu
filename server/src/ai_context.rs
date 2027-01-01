//! What the AI is given to read: the owner's messages as compact, dated text. One block per chat, with its app, kind and
//! description first, then the messages oldest first under a line per day, each with its time, sender, and who it answers:
//!
//!     ## Judo Team
//!     WhatsApp group, 14 people, 3 unread
//!     About (written by the owner): …
//!     -- Wed 23 Dec 2026 (yesterday) --
//!     18:02 Dana: who is coming tomorrow?
//!     18:05 Me (to Dana "who is coming tomorrow?"): I am [reactions: 👍 Dana]
//!
//! When the question is about certain chats, those get most of the room and are read without gaps.

use crate::ai_find::{hits, marks, read_note};
use crate::ai_model::Conf;
use crate::ai_names::{ME, apart, twins};
use crate::ai_text::{flat, said, unnamed};
use crate::store::{R, Store};
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, Utc};
use chrono_tz::Tz;
use rusqlite::params_from_iter;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// How much of the owner's messages a question may carry.
pub struct Budget {
    pub context: usize, // characters in all
    body: usize,        // characters per message
    per_chat: i64,      // newest messages looked at in a chat the question is about
    pub(crate) hits: i64,          // messages with the question's words, or from someone it names
    pub(crate) around: usize,      // how many of those also bring the messages next to them
    overview: usize,    // newest chats listed, each with who spoke last and how many are unread
    overview_text: usize,
    unread_chats: usize, // unread chats whose latest messages come first
    unread_msgs: i64,
    pub about: usize, // characters of a chat's description
}
/// A small model on a plain processor reads about 24 tokens a second (Hebrew takes more tokens than English),
/// so the context stays near 1,500 tokens: about a minute before the answer starts.
const LOCAL: Budget = Budget { context: 3_500, body: 160, per_chat: 60, hits: 15, around: 0, overview: 12, overview_text: 80, unread_chats: 3, unread_msgs: 4, about: 200 };
/// A cloud model reads fast and holds far more. The owner picks how much (Settings > AI): small is about
/// 10,000 tokens, medium about 30,000, large about 100,000.
const SMALL: Budget = Budget { context: 40_000, body: 600, per_chat: 400, hits: 60, around: 8, overview: 30, overview_text: 120, unread_chats: 8, unread_msgs: 12, about: 600 };
const MEDIUM: Budget = Budget { context: 120_000, body: 800, per_chat: 1_200, hits: 150, around: 15, overview: 80, overview_text: 120, unread_chats: 15, unread_msgs: 20, about: 1_000 };
const LARGE: Budget = Budget { context: 400_000, body: 1_200, per_chat: 4_000, hits: 400, around: 25, overview: 200, overview_text: 150, unread_chats: 30, unread_msgs: 40, about: 1_000 };
/// The share (percent) of the room for the chats a question is about; the rest shows what else is going on.
const FOCUS_SHARE: usize = 75;
/// The fill query fetches about one message per this many characters of budget left.
const FILL_CHARS_PER_ROW: usize = 40;
const QUOTE: usize = 50;
const REACTIONS: usize = 150;
const DAY_MS: i64 = 86_400_000;
const ZONE_KEY: &str = "owner_tz";

/// The budget for the saved choice: Ollama on this computer always gets the small local one.
pub fn budget(conf: &Conf) -> &'static Budget {
    if conf.is_local() { return &LOCAL }
    match conf.size.as_str() { "small" => &SMALL, "large" => &LARGE, _ => &MEDIUM }
}

/// The oldest message time AI may read (0 = everything).
pub fn since(days: u32, now_ms: i64) -> i64 { if days == 0 { 0 } else { now_ms - days as i64 * DAY_MS } }

pub fn app_name(pf: &str) -> &'static str {
    match pf { "wa" => "WhatsApp", "ig" => "Instagram", "tg" => "Telegram", "tt" => "TikTok", _ => "Matrix" }
}

/// The owner's clock. The server often runs on UTC, so the app says which timezone the owner is in.
#[derive(Clone, Copy)]
pub struct Clock { pub(crate) tz: Option<Tz>, pub now: i64 }

impl Clock {
    pub fn at(&self, ms: i64) -> NaiveDateTime {
        let t: DateTime<Utc> = DateTime::from_timestamp_millis(ms).unwrap_or_default();
        match self.tz { Some(z) => t.with_timezone(&z).naive_local(), None => t.with_timezone(&Local).naive_local() }
    }
    fn day(&self, d: NaiveDate) -> String {
        let note = match (self.at(self.now).date() - d).num_days() { 0 => " (today)", 1 => " (yesterday)", _ => "" };
        format!("{}{note}", d.format("%a %-d %b %Y"))
    }
    /// "tomorrow Fri 1 Jan, Sat 2 Jan, …" for a week.
    pub fn next_days(&self) -> String {
        let today = self.at(self.now).date();
        let days: Vec<String> = (1..=7).filter_map(|i| today.checked_add_days(chrono::Days::new(i))).map(|d| d.format("%a %-d %b").to_string()).collect();
        format!("tomorrow {}", days.join(", "))
    }
    /// "Fri 2 Jan = 2026-01-02" for the day of `from` and those after it: small models cannot count days.
    pub fn days_from(&self, from: i64, n: u64) -> String {
        let first = self.at(from).date();
        (0..n).filter_map(|i| first.checked_add_days(chrono::Days::new(i))).enumerate().map(|(i, d)| {
            format!("{}{} = {d}", ["\"today\" ", "\"tomorrow\" "].get(i).unwrap_or(&""), d.format("%a %-d %b"))
        }).collect::<Vec<_>>().join(", ")
    }
    pub(crate) fn stamp(&self, ms: i64) -> String { let t = self.at(ms); format!("{}, {}", self.day(t.date()), t.format("%H:%M")) }
}

impl Store {
    /// Keeps the owner's timezone when the app sends a valid one; the clock everything is dated by.
    pub(crate) fn owner_clock(&self, sent: Option<&str>, now: i64) -> R<Clock> {
        let saved = self.get(ZONE_KEY)?;
        if let Some(tz) = sent.and_then(|s| s.parse::<Tz>().ok()) {
            if saved.as_deref() != Some(tz.name()) { self.set(ZONE_KEY, tz.name())? }
            return Ok(Clock { tz: Some(tz), now });
        }
        Ok(Clock { tz: saved.and_then(|s| s.parse().ok()), now })
    }
}

struct Room { name: String, pf: String, group: bool, unread: i64, muted: bool, archived: bool, people: i64, about: String, mine: bool, last: i64 }
/// One message. `user` is the sender's account, `reacts` who reacted ("👍 Dana, ❤️ Me").
pub(crate) struct Line { pub id: String, pub room: String, pub ts: i64, pub me: bool, user: String, who: String, pub text: String, reply: Option<(String, String)>, reacts: String }

pub(crate) const WHO: &str = "coalesce(nullif(p.name,''), nullif(mb.name,''), nullif(k.name,''), '')";

impl Store {
    pub(crate) fn ai_lines(&self, cond: &str, args: &[String], since: i64, order: &str, limit: i64) -> R<Vec<Line>> {
        let sql = format!(
            "SELECT m.id, m.room, m.ts, m.me, m.sender, m.body, m.content, {WHO}, q.me, q.sender, q.body, q.content,
                    coalesce(nullif(qp.name,''), nullif(qm.name,''), nullif(qk.name,''), ''),
                    (SELECT group_concat(x.key || ' ' || CASE WHEN x.me THEN '{ME}' ELSE coalesce(nullif(xp.name,''), nullif(xm.name,''), 'someone') END, ', ')
                     FROM reactions x LEFT JOIN members xm ON xm.room=x.room AND xm.user=x.sender
                     LEFT JOIN accounts xa ON xa.user=x.sender LEFT JOIN people xp ON xp.id=xa.person
                     WHERE x.target=m.id AND x.key NOT LIKE 'mxc:%')
             FROM messages m JOIN rooms r ON r.id=m.room
             LEFT JOIN members mb ON mb.room=m.room AND mb.user=m.sender
             LEFT JOIN accounts a ON a.user=m.sender LEFT JOIN people p ON p.id=a.person LEFT JOIN known k ON k.user=m.sender
             LEFT JOIN messages q ON q.id=m.reply_to AND q.deleted=0
             LEFT JOIN members qm ON qm.room=q.room AND qm.user=q.sender
             LEFT JOIN accounts qa ON qa.user=q.sender LEFT JOIN people qp ON qp.id=qa.person LEFT JOIN known qk ON qk.user=q.sender
             WHERE r.hidden=0 AND m.deleted=0 AND m.sched=0 AND (m.body<>'' OR m.content LIKE '%\"url\"%')
               AND m.body NOT LIKE 'Decrypting message from WhatsApp failed%' AND m.ts>={since} AND ({cond})
             ORDER BY m.ts {order} LIMIT {limit}");
        let name = |me: bool, sender: String, name: String| if me { ME.into() } else if name.is_empty() { unnamed(&sender) } else { flat(&name, 60) };
        let parse = |c: Option<String>| c.and_then(|c| serde_json::from_str::<Value>(&c).ok());
        self.0.prepare(&sql)?.query_map(params_from_iter(args.iter()), |r| {
            let id: String = r.get(0)?;
            let heard = || self.get(&crate::transcript::cache_key(&id)).ok().flatten()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok()).and_then(|v| v["text"].as_str().map(str::to_string));
            let reply = match r.get::<_, Option<bool>>(8)? {
                Some(me) => Some((name(me, r.get(9)?, r.get(12)?), said(parse(r.get(11)?).as_ref(), &r.get::<_, String>(10)?, &[], || None))),
                None => None,
            };
            let content = parse(r.get(6)?);
            let votes = if content.as_ref().is_some_and(|c| c.get(crate::poll::START).is_some()) { self.ai_votes(&id)? } else { Vec::new() };
            let text = said(content.as_ref(), &r.get::<_, String>(5)?, &votes, heard);
            let reacts = flat(&r.get::<_, Option<String>>(13)?.unwrap_or_default(), REACTIONS);
            Ok(Line { room: r.get(1)?, ts: r.get(2)?, me: r.get(3)?, user: r.get(4)?, who: name(r.get(3)?, r.get(4)?, r.get(7)?), text, reply, reacts, id: id.clone() })
        })?.collect()
    }

    fn ai_rooms(&self, skip: &HashSet<String>) -> R<HashMap<String, Room>> {
        let rows: Vec<(String, Room)> = self.0.prepare("SELECT r.id, r.name, r.pf, r.grp, r.unread, r.muted, r.archived,
                (SELECT count(*) FROM members WHERE room=r.id), coalesce(a.text,''), coalesce(a.mine,0), r.last_ts
             FROM rooms r LEFT JOIN chat_about a ON a.room=r.id WHERE r.hidden=0")?
            .query_map([], |r| Ok((r.get(0)?, Room { name: flat(&r.get::<_, String>(1)?, 100), pf: r.get(2)?, group: r.get(3)?, unread: r.get(4)?,
                muted: r.get(5)?, archived: r.get(6)?, people: r.get(7)?, about: r.get(8)?, mine: r.get(9)?, last: r.get(10)? })))?.collect::<R<_>>()?;
        let mut rooms: HashMap<String, Room> = rows.into_iter().filter(|(id, _)| !skip.contains(id)).collect();
        for (id, name) in apart(rooms.iter().map(|(id, r)| (id.as_str(), r.name.as_str(), app_name(&r.pf))).collect()) {
            if let Some(r) = rooms.get_mut(&id) { r.name = name }
        }
        Ok(rooms)
    }
}

/// What a question needs read.
pub struct Want<'a> { pub question: &'a str, pub focus: &'a [String], pub skip: &'a HashSet<String>, pub since: i64, pub clock: Clock }

/// The text for the model, and one line for the owner about what it holds.
pub struct Built { pub text: String, pub read: String }

struct Writer<'a> { rooms: &'a HashMap<String, Room>, clock: Clock, b: &'a Budget }

impl Writer<'_> {
    fn head(&self, room: &str, focus: bool) -> String {
        let Some(r) = self.rooms.get(room) else { return String::new() };
        let mut out = format!("\n## {}\n{}", r.name, app_name(&r.pf));
        if r.group { out.push_str(&format!(" group, {} people", r.people)) } else { out.push_str(", one-to-one chat") }
        if r.unread > 0 { out.push_str(&format!(", {} unread", r.unread)) }
        out.push('\n');
        // Other chats' descriptions are cut short: they are only there to say what kind of chat it is.
        let about = flat(&r.about, if focus { self.b.about } else { self.b.about.min(160) });
        if !about.is_empty() && (focus || self.b.around > 0) {
            out.push_str(&format!("About ({}): {about}\n", if r.mine { "written by the owner" } else { "an AI's earlier note" }));
        }
        out
    }
    fn row(&self, l: &Line) -> String {
        let to = l.reply.as_ref().map(|(who, t)| format!(" (to {who} \"{}\")", flat(t, QUOTE))).unwrap_or_default();
        let reacts = if l.reacts.is_empty() { String::new() } else { format!(" [reactions: {}]", l.reacts) };
        format!("{} {}{to}: {}{reacts}\n", self.clock.at(l.ts).format("%H:%M"), l.who, flat(&l.text, self.b.body))
    }
    fn day(&self, l: &Line) -> String { format!("-- {} --\n", self.clock.day(self.clock.at(l.ts).date())) }

    /// Lines of one chat, oldest first, with a line for each new day.
    fn rows(&self, lines: &[&Line]) -> String {
        self.marked(lines, |_| "")
    }

    /// The same, with a mark in front of some lines.
    fn marked(&self, lines: &[&Line], mark: impl Fn(&Line) -> &'static str) -> String {
        let mut out = String::new();
        let mut day = None;
        let twins = twins(lines.iter().map(|l| (l.who.as_str(), l.user.as_str())));
        for l in lines {
            let d = self.clock.at(l.ts).date();
            if day != Some(d) { out.push_str(&self.day(l)); day = Some(d) }
            out.push_str(mark(l));
            let row = self.row(l);
            match twins.get(l.user.as_str()) {
                Some(end) => out.push_str(&row.replacen(&l.who, &format!("{} (…{end})", l.who), 1)),
                None => out.push_str(&row),
            }
        }
        out
    }

    /// The newest messages of `lines` (newest first) that fit in `room` characters, without gaps.
    fn newest_that_fit(&self, lines: Vec<Line>, room: usize) -> Vec<Line> {
        let (mut used, mut day) = (0, None);
        lines.into_iter().take_while(|l| {
            let d = self.clock.at(l.ts).date();
            used += self.row(l).len() + if day == Some(d) { 0 } else { self.day(l).len() };
            day = Some(d);
            used <= room
        }).collect()
    }

    /// Keeps lines in priority order while they fit in `room` characters, each once, only from chats that may be read.
    fn pick(&self, lines: Vec<Line>, seen: &mut HashSet<String>, room: usize) -> Vec<Line> {
        let mut used = 0;
        let mut places = HashSet::new();
        let mut kept = Vec::new();
        for l in lines {
            if !self.rooms.contains_key(&l.room) || seen.contains(&l.id) { continue }
            let day = (l.room.clone(), Some(self.clock.at(l.ts).date()));
            let chat = (l.room.clone(), None);
            let cost = self.row(&l).len() + if places.contains(&day) { 0 } else { self.day(&l).len() }
                + if places.contains(&chat) { 0 } else { self.head(&l.room, false).len() };
            if used + cost > room { continue }
            used += cost;
            seen.insert(l.id.clone());
            places.extend([day, chat]);
            kept.push(l);
        }
        kept
    }

    /// Lines of many chats: the chat with the newest message first, oldest message first inside each.
    fn by_chat(&self, lines: &[Line]) -> String {
        let mut chats: HashMap<&str, Vec<&Line>> = HashMap::new();
        for l in lines { chats.entry(&l.room).or_default().push(l) }
        let mut chats: Vec<_> = chats.into_iter().collect();
        for (_, ls) in &mut chats { ls.sort_by_key(|l| l.ts) }
        chats.sort_by_key(|(id, ls)| (-ls.last().map_or(0, |l| l.ts), *id));
        chats.iter().map(|(id, ls)| self.head(id, false) + &self.rows(ls)).collect()
    }

    /// The newest chats with their last message, at most `most`.
    fn overview(&self, store: &Store, most: usize, since: i64) -> R<(String, Vec<String>)> {
        let mut ids: Vec<(&String, &Room)> = self.rooms.iter().filter(|(_, r)| !r.archived && r.last >= since).collect();
        ids.sort_by_key(|(id, r)| (-r.last, *id));
        let mut out = String::from("Your newest chats (newest first):\n");
        let mut unread = Vec::new();
        for (id, r) in ids.into_iter().take(most) {
            let Some(l) = store.ai_lines("m.room=?1", std::slice::from_ref(id), since, "DESC", 1)?.pop() else { continue };
            let note = if r.unread > 0 { format!(", {} unread{}", r.unread, if r.muted { ", muted" } else { "" }) } else { String::new() };
            out.push_str(&format!("- {} ({}{}{note}). Last: {}, {}: {}\n", r.name, app_name(&r.pf), if r.group { " group" } else { "" },
                l.who, self.clock.stamp(l.ts), flat(&l.text, self.b.overview_text)));
            if r.unread > 0 && !r.muted && !l.me { unread.push(id.clone()) }
        }
        Ok((out, unread))
    }
}

/// The messages for a question. About certain chats: those without gaps, then what else fits the question. About
/// everything: the newest chats, unread ones, messages with its words, then the newest messages until the room is full.
/// Only messages since `since` are read, never those of skipped or hidden chats.
pub fn build(store: &Store, w: &Want, b: &Budget) -> R<Built> {
    let rooms = store.ai_rooms(w.skip)?;
    let wr = Writer { rooms: &rooms, clock: w.clock, b };
    let focus: Vec<&String> = w.focus.iter().filter(|id| rooms.contains_key(*id)).collect();
    let mut seen = HashSet::new();
    if !focus.is_empty() {
        // A small model does best with nothing but the chat in question.
        let alone = b.around == 0;
        let share = b.context * if alone { 100 } else { FOCUS_SHARE } / 100 / focus.len();
        let mut out = String::from("The chats this question is about:\n");
        let mut all = Vec::new();
        for id in &focus {
            let head = wr.head(id, true);
            let found = store.ai_lines("m.room=?1", std::slice::from_ref(*id), w.since, "DESC", b.per_chat)?;
            let total = found.len();
            let mut lines = wr.newest_that_fit(found, share.saturating_sub(head.len() + 120));
            lines.reverse();
            out.push_str(&head);
            let last = rooms[*id].last;
            if lines.is_empty() {
                let when = if last > 0 { format!(" The last one was on {}.", w.clock.stamp(last)) } else { String::new() };
                out.push_str(&format!("(No messages here in the time you can read.{when})\n"));
            } else if lines.len() < total { out.push_str(&format!("(The newest {} messages; there are older ones you were not given.)\n", lines.len())) }
            out.push_str(&wr.rows(&lines.iter().collect::<Vec<_>>()));
            seen.extend(lines.iter().map(|l| l.id.clone()));
            all.extend(lines);
        }
        if !alone {
            let others: Vec<Line> = hits(store, w, b)?.into_iter().filter(|l| !focus.contains(&&l.room)).collect();
            let kept = wr.pick(others, &mut seen, (b.context / 5).min(b.context.saturating_sub(out.len() + 100)));
            if !kept.is_empty() { out.push_str("\nFrom other chats, single messages that share words with the question:\n"); out.push_str(&wr.by_chat(&kept)) }
        }
        let names: Vec<String> = focus.iter().map(|id| rooms[*id].name.clone()).collect();
        return Ok(Built { text: out, read: read_note(&all, &names, w.clock) });
    }
    let (mut out, unread) = wr.overview(store, b.overview, w.since)?;
    let mut lines = Vec::new();
    lines.extend(hits(store, w, b)?);
    for room in unread.into_iter().take(b.unread_chats) { lines.extend(store.ai_lines("m.room=?1", &[room], w.since, "DESC", b.unread_msgs)?) }
    let fill = (b.context.saturating_sub(out.len()) / FILL_CHARS_PER_ROW) as i64;
    if fill > 0 {
        let skipped: Vec<String> = w.skip.iter().cloned().collect();
        lines.extend(store.ai_lines(&format!("m.room NOT IN ({})", marks(skipped.len())), &skipped, w.since, "DESC", fill)?);
    }
    out.push_str("\nMessages, by chat (some may be left out between those shown):\n");
    let kept = wr.pick(lines, &mut seen, b.context.saturating_sub(out.len()));
    out.push_str(&wr.by_chat(&kept));
    Ok(Built { read: read_note(&kept, &[], w.clock), text: out })
}

/// The owner's messages since `since`, within the chosen model's budget, leaving out chats with AI off (recap.rs).
pub fn recent(store: &Store, conf: &Conf, since: i64) -> R<String> {
    let skip: HashSet<String> = store.ai_off_rooms()?.into_iter().collect();
    let clock = store.owner_clock(None, crate::when::now_ms())?;
    Ok(build(store, &Want { question: "", focus: &[], skip: &skip, since, clock }, budget(conf))?.text)
}

/// One chat's newest messages in at most `room` characters, for writing its description (about.rs), and how many.
pub fn one_chat(store: &Store, conf: &Conf, id: &str, since: i64, room: usize) -> R<(String, usize)> {
    let b = budget(conf);
    let rooms = store.ai_rooms(&HashSet::new())?;
    let wr = Writer { rooms: &rooms, clock: store.owner_clock(None, crate::when::now_ms())?, b };
    let found = store.ai_lines("m.room=?1", &[id.to_string()], since, "DESC", b.per_chat)?;
    let mut lines = wr.newest_that_fit(found, room);
    lines.reverse();
    Ok((wr.rows(&lines.iter().collect::<Vec<_>>()), lines.len()))
}

/// The end of one chat, for the features that look at a single conversation (emergencies, dates, send guard…).
pub(crate) struct Talk { pub lines: Vec<Line>, pub text: String }

const TALK: Budget = Budget { context: 5_000, body: 500, ..SMALL };

/// The newest `most` messages up to `upto` (ms), oldest first, written like everything else the AI reads, under a line
/// that says what chat this is. `mark` puts a word before some of them. None when the chat is hidden or has AI off.
pub(crate) fn talk(store: &Store, id: &str, most: i64, upto: i64, clock: Clock, mark: impl Fn(&Line) -> &'static str) -> R<Option<Talk>> {
    let skip: HashSet<String> = store.ai_off_rooms()?.into_iter().collect();
    let rooms = store.ai_rooms(&skip)?;
    if !rooms.contains_key(id) { return Ok(None) }
    let wr = Writer { rooms: &rooms, clock, b: &TALK };
    let found = store.ai_lines(&format!("m.room=?1 AND m.ts<={upto}"), &[id.to_string()], 0, "DESC", most)?;
    let mut lines = wr.newest_that_fit(found, TALK.context);
    lines.reverse();
    let text = format!("{}{}", wr.head(id, true).trim_start(), wr.marked(&lines.iter().collect::<Vec<_>>(), mark));
    Ok(Some(Talk { text, lines }))
}

/// How a chat began: its first `most` messages from both sides (scam_ai.rs).
pub(crate) fn beginning(store: &Store, id: &str, most: i64, clock: Clock) -> R<String> {
    let lines = store.ai_lines("m.room=?1", &[id.to_string()], 0, "ASC", most)?;
    Ok(Writer { rooms: &HashMap::new(), clock, b: &TALK }.rows(&lines.iter().collect::<Vec<_>>()))
}

/// The name each readable chat goes by in what the AI reads (two chats never share one).
pub fn room_names(store: &Store) -> R<HashMap<String, String>> {
    let skip: HashSet<String> = store.ai_off_rooms()?.into_iter().collect();
    Ok(store.ai_rooms(&skip)?.into_iter().map(|(id, r)| (id, r.name)).collect())
}

#[cfg(test)]
#[path = "ai_context_tests.rs"]
mod tests;
