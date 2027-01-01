//! Dates people mention about their own life ("my exam is on Friday", "it's my birthday on the 3rd"),
//! kept so the owner can ask about them: Home lists what is coming up and the morning of the day brings
//! a reminder. Only one-to-one chats the AI may read; a cheap word check decides which messages the
//! model sees at all.

use crate::ai_context::{Clock, talk};
use crate::api::{Res, internal};
use crate::store::Store;
use crate::{App, ai_model, emergency, when};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get};
use axum::{Json, Router};
use chrono::{Datelike, Local, NaiveDate, NaiveDateTime, Timelike};
use rusqlite::{Result as R, params};
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS dates(id INTEGER PRIMARY KEY, room TEXT NOT NULL, what TEXT NOT NULL,
  day TEXT NOT NULL, yearly INTEGER NOT NULL DEFAULT 0, quote TEXT NOT NULL DEFAULT '', msg TEXT, made INTEGER NOT NULL,
  told TEXT NOT NULL DEFAULT '', UNIQUE(room, what, day));";

const TICK: Duration = Duration::from_secs(60);
/// Old history a bridge loads is never read for dates.
const FRESH_MS: i64 = 24 * 3600 * 1000;
const PER_TICK: i64 = 30;
/// The message itself and those before it.
const CONTEXT: i64 = 4;
const MAX_TEXT: usize = 600;
/// A one-time date further away than this is most likely misread.
const AHEAD_DAYS: i64 = 370;
/// Home lists what comes up within this many days.
const LIST_DAYS: i64 = 30;
/// One-time dates leave a week after they passed.
const KEEP_DAYS: i64 = 7;
/// Reminders go out from this hour of the day.
const REMIND_HOUR: u32 = 9;
const SEEN: &str = "dates_seen";

const SYSTEM: &str = "You read the last message of a chat and pick out dates worth remembering in the SENDER's life, so the \
owner can ask about them later: a birthday, an exam, a trip or flight, a job interview, a medical appointment, a \
wedding, moving home, a deadline that matters to them. Ignore: plans the two of them are arranging together for the \
next hours, vague times (\"soon\", \"next month sometime\"), things already over, prices, phone numbers. The message can \
be in any language. Earlier messages only help you understand it (\"Friday\" may answer \"when is your exam?\"); take no dates \
from them. \"Tomorrow\" and weekdays count from the day the message was sent: find the exact calendar day in the list you get. Answer with JSON only: \
{\"dates\":[{\"what\":\"<2 to 5 words in English, like Driving exam>\",\"day\":\"YYYY-MM-DD\",\"yearly\":true or false}]}. \
yearly is true only for birthdays and anniversaries. Never add a date \
that the message does not mention. Nothing worth remembering: {\"dates\":[]}.";

/// Words that make a message worth showing to the model (English, Hebrew, Russian).
const HINTS: &[&str] = &["birthday", "bday", "exam", "interview", "flight", "flying", "wedding", "surgery", "appointment",
    "anniversary", "graduation", "tomorrow", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
    "next week", "january", "february", "march ", "april", "june", "july", "august", "september", "october", "november", "december",
    "יום הולדת", "יומולדת", "מבחן", "בחינה", "ראיון", "טיסה", "חתונה", "ניתוח", "מחר", "מחרתיים", "ביום ", "שבוע הבא", "בגרות",
    "день рождения", "экзамен", "собеседование", "рейс", "лечу", "свадьба", "операция", "завтра", "послезавтра",
    "понедельник", "вторник", "сред", "четверг", "пятниц", "суббот", "воскресень", "следующей неделе"];

/// A cheap first look: how many hint words and digits written like a date (12.3, 3/12) there are. Also the most dates a
/// message can hold: small models add invented ones to a real one.
fn hints(text: &str) -> usize {
    let t = text.to_lowercase();
    let b = t.as_bytes();
    HINTS.iter().filter(|h| t.contains(*h)).count() + b.windows(3).filter(|w| w[0].is_ascii_digit() && (w[1] == b'.' || w[1] == b'/') && w[2].is_ascii_digit()).count()
}

#[derive(Debug, PartialEq)]
struct Found { what: String, day: NaiveDate, yearly: bool }

/// Reads the model's answer; a day that cannot be right is dropped.
fn parse(reply: &str, today: NaiveDate) -> Vec<Found> {
    let Some(v) = emergency::first_object(reply).and_then(|o| serde_json::from_str::<Value>(o).ok()) else { return Vec::new() };
    v["dates"].as_array().into_iter().flatten().filter_map(|d| {
        let what: String = d["what"].as_str()?.trim().chars().take(60).collect();
        let day = NaiveDate::parse_from_str(d["day"].as_str()?.trim(), "%Y-%m-%d").ok()?;
        let yearly = d["yearly"].as_bool().unwrap_or(false);
        let ahead = (day - today).num_days();
        (!what.is_empty() && (yearly || (0..=AHEAD_DAYS).contains(&ahead))).then_some(Found { what, day, yearly })
    }).take(3).collect()
}

/// The next time a date comes round: itself for a one-time date, this or next year for a yearly one.
fn next(day: NaiveDate, yearly: bool, today: NaiveDate) -> NaiveDate {
    if !yearly { return day }
    let in_year = |y: i32| day.with_year(y).unwrap_or_else(|| NaiveDate::from_ymd_opt(y, 3, 1).unwrap_or(day)); // 29 Feb
    let this = in_year(today.year());
    if this >= today { this } else { in_year(today.year() + 1) }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DateNote { id: i64, chat: String, name: String, what: String, day: String, yearly: bool, quote: String, in_days: i64 }

struct Row { id: i64, room: String, name: String, what: String, day: NaiveDate, yearly: bool, quote: String, told: String }

impl Store {
    /// New incoming texts in one-to-one chats the AI may read: (id, room, time, text, chat name).
    fn date_candidates(&self, after: i64) -> R<Vec<(String, String, i64, String, String)>> {
        self.0.prepare("SELECT m.id, m.room, m.ts, m.body, r.name FROM messages m JOIN rooms r ON r.id=m.room
            WHERE m.me=0 AND m.deleted=0 AND m.sched=0 AND m.body<>'' AND r.hidden=0 AND r.grp=0 AND coalesce(r.ai_off,0)=0 AND m.ts>?1
            ORDER BY m.ts LIMIT ?2")?
            .query_map(params![after, PER_TICK], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?.collect()
    }
    fn add_date(&self, room: &str, f: &Found, quote: &str, msg: &str, now: i64) -> R<bool> {
        Ok(self.0.execute("INSERT OR IGNORE INTO dates(room,what,day,yearly,quote,msg,made) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![room, f.what, f.day.to_string(), f.yearly, quote, msg, now])? > 0)
    }
    fn date_rows(&self) -> R<Vec<Row>> {
        type Raw = (i64, String, String, String, String, bool, String, String);
        let raw: Vec<Raw> = self.0.prepare("SELECT d.id, d.room, r.name, d.what, d.day, d.yearly, d.quote, d.told FROM dates d JOIN rooms r ON r.id=d.room WHERE r.hidden=0")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)))?.collect::<R<_>>()?;
        Ok(raw.into_iter().filter_map(|(id, room, name, what, day, yearly, quote, told)| {
            Some(Row { id, room, name, what, day: NaiveDate::parse_from_str(&day, "%Y-%m-%d").ok()?, yearly, quote, told })
        }).collect())
    }
    fn set_told(&self, id: i64, day: &str) -> R<()> { self.0.execute("UPDATE dates SET told=?2 WHERE id=?1", params![id, day]).map(|_| ()) }
    fn remove_date(&self, id: i64) -> R<bool> { Ok(self.0.execute("DELETE FROM dates WHERE id=?1", [id])? > 0) }
    fn drop_passed(&self, before: &str) -> R<usize> { self.0.execute("DELETE FROM dates WHERE yearly=0 AND day<?1", [before]) }
}

fn clip(s: &str) -> String {
    let s = s.replace('\n', " ");
    if s.chars().count() <= MAX_TEXT { s } else { s.chars().take(MAX_TEXT).collect() }
}

/// What the model reads: the message with a few before it, and the calendar days that follow it.
fn question(store: &Store, room: &str, ts: i64, name: &str, clock: Clock) -> R<Option<String>> {
    let Some(t) = talk(store, room, CONTEXT, ts, clock, |l| if l.ts == ts && !l.me { "THE MESSAGE: " } else { "" })? else { return Ok(None) };
    Ok(Some(format!("{}\nThe sender is {name}. \"Me\" is the owner.\nDays from when it was sent: {}", t.text, clock.days_from(ts, 15))))
}

/// The owner's day and time now.
fn owner_now(store: &Store) -> NaiveDateTime {
    let now = when::now_ms();
    store.owner_clock(None, now).map(|c| c.at(now)).unwrap_or_else(|_| Local::now().naive_local())
}

/// Reads the messages that arrived since the last look. The mark moves on even when the model fails:
/// a missed date is better than asking about the same message forever.
async fn read_new(app: &App) {
    let now = when::now_ms();
    let seen = app.store().get(SEEN).ok().flatten().and_then(|s| s.parse::<i64>().ok()).unwrap_or(0).max(now - FRESH_MS);
    let found = app.store().date_candidates(seen);
    let list = match found { Ok(l) => l, Err(e) => { tracing::error!("dates: {e}"); return } };
    let Some(newest) = list.iter().map(|m| m.2).max() else { return };
    let worth: Vec<_> = list.into_iter().filter(|m| hints(&m.3) > 0).collect();
    if !worth.is_empty() {
        let conf = ai_model::load(app);
        if !conf.ready() { return } // nothing to ask yet: look again once a model is set up
        let Ok(clock) = app.store().owner_clock(None, now) else { return };
        for (id, room, ts, text, name) in worth {
            let ask = question(&app.store(), &room, ts, &name, clock);
            let ask = match ask { Ok(Some(a)) => a, Ok(None) => continue, Err(e) => { tracing::error!("dates: {e}"); continue } };
            match emergency::ask_model(&conf, SYSTEM, &ask).await {
                Ok(reply) => for f in parse(&reply, clock.at(now).date()).into_iter().take(hints(&text)) {
                    if let Err(e) = app.store().add_date(&room, &f, &clip(&text).chars().take(140).collect::<String>(), &id, now) { tracing::error!("dates: {e}") }
                },
                Err(e) => tracing::warn!("dates: {e}"),
            }
        }
    }
    if let Err(e) = app.store().set(SEEN, &newest.to_string()) { tracing::error!("dates: {e}") }
}

/// On the morning of the day: one reminder per date.
fn remind(app: &App) {
    let now = owner_now(&app.store());
    if now.hour() < REMIND_HOUR { return }
    let (today, key) = (now.date(), now.format("%Y-%m-%d").to_string());
    let _ = app.store().drop_passed(&(today - chrono::Duration::days(KEEP_DAYS)).to_string());
    let rows = app.store().date_rows().unwrap_or_default();
    for r in rows.into_iter().filter(|r| next(r.day, r.yearly, today) == today && r.told != key) {
        if app.store().set_told(r.id, &key).is_err() { continue }
        let chat = app.store().chat_id_of(&r.room).map(|c| c.0).unwrap_or_else(|_| r.room.clone());
        let body = format!("{} is today. A good moment to write", r.what);
        crate::push::notify_note(app, &chat, &format!("date-{}-{key}", r.id), &r.name, &body);
    }
}

pub async fn run(app: Arc<App>) {
    loop {
        tokio::time::sleep(TICK).await;
        read_new(&app).await;
        remind(&app);
    }
}

/// `GET /v1/dates`: what comes up in the next 30 days, soonest first.
async fn list(State(app): State<Arc<App>>) -> Res<Json<Vec<DateNote>>> {
    let store = app.store();
    let today = owner_now(&store).date();
    let mut out = Vec::new();
    for r in store.date_rows().map_err(internal)? {
        let day = next(r.day, r.yearly, today);
        let in_days = (day - today).num_days();
        if !(0..=LIST_DAYS).contains(&in_days) { continue }
        out.push(DateNote { id: r.id, chat: store.chat_id_of(&r.room).map_err(internal)?.0, name: r.name, what: r.what, day: day.to_string(), yearly: r.yearly, quote: r.quote, in_days });
    }
    out.sort_by_key(|d| d.in_days);
    Ok(Json(out))
}

async fn remove(State(app): State<Arc<App>>, Path(id): Path<i64>) -> Res<StatusCode> {
    if app.store().remove_date(id).map_err(internal)? { Ok(StatusCode::NO_CONTENT) } else { Err((StatusCode::NOT_FOUND, "No such date".into())) }
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/dates", get(list)).route("/v1/dates/{id}", delete(remove))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn d(y: i32, m: u32, day: u32) -> NaiveDate { NaiveDate::from_ymd_opt(y, m, day).unwrap() }

    #[test]
    fn only_messages_with_a_hint_reach_the_model() {
        assert_eq!(hints("tomorrow at 9, wish me luck"), 1, "one date at most");
        assert!(hints("My exam is on Friday") > 0);
        assert!(hints("יש לי מבחן ביום חמישי") > 0);
        assert!(hints("у меня завтра собеседование") > 0);
        assert!(hints("flying out 12/3") > 0);
        assert_eq!(hints("ok thanks"), 0);
        assert_eq!(hints("costs 40 shekels"), 0);
    }

    #[test]
    fn reads_the_answer_and_drops_days_that_cannot_be_right() {
        let today = d(2026, 12, 8);
        let got = parse("Sure: {\"dates\":[{\"what\":\"Driving exam\",\"day\":\"2026-12-11\",\"yearly\":false},
            {\"what\":\"Birthday\",\"day\":\"1999-03-03\",\"yearly\":true},
            {\"what\":\"Old trip\",\"day\":\"2026-11-01\",\"yearly\":false},
            {\"what\":\"\",\"day\":\"2026-12-20\"},{\"what\":\"Bad\",\"day\":\"Friday\"}]}", today);
        assert_eq!(got, vec![Found { what: "Driving exam".into(), day: d(2026, 12, 11), yearly: false },
            Found { what: "Birthday".into(), day: d(1999, 3, 3), yearly: true }]);
        assert!(parse("{\"dates\":[]}", today).is_empty());
        assert!(parse("no idea", today).is_empty());
    }

    #[test]
    fn the_model_gets_the_message_its_context_and_the_days_after_it() {
        let s = Store::open(":memory:").unwrap();
        s.0.execute_batch("INSERT INTO rooms(id,name,pf,grp) VALUES('!a','Omer','wa',0);
            INSERT INTO messages(id,room,ts,sender,me,body) VALUES('1','!a',1798146000000,'@me:h',1,'when is your exam?'),
              ('2','!a',1798149900000,'@whatsapp_1:h',0,'tomorrow'),('3','!a',1798150000000,'@whatsapp_1:h',0,'later talk');").unwrap();
        let clock = s.owner_clock(Some("Asia/Jerusalem"), 1_798_160_000_000).unwrap();
        let q = question(&s, "!a", 1_798_149_900_000, "Omer", clock).unwrap().unwrap();
        assert!(q.contains("23:00 Me: when is your exam?") && q.contains("THE MESSAGE: 00:05 +1: tomorrow") && !q.contains("later talk"), "{q}");
        assert!(q.contains("sent: \"today\" Fri 25 Dec = 2026-12-25, \"tomorrow\" Sat 26 Dec = 2026-12-26, Sun 27 Dec"), "the owner's day, not the server's: {q}");
    }

    #[test]
    fn a_yearly_date_comes_round_each_year() {
        let today = d(2026, 12, 8);
        assert_eq!(next(d(1999, 12, 8), true, today), d(2026, 12, 8));
        assert_eq!(next(d(1999, 3, 3), true, today), d(2027, 3, 3));
        assert_eq!(next(d(2000, 2, 29), true, today), d(2027, 3, 1));
        assert_eq!(next(d(2026, 12, 11), false, today), d(2026, 12, 11));
    }

    #[test]
    fn a_date_is_kept_once() {
        let s = Store::open(":memory:").unwrap();
        let f = Found { what: "Exam".into(), day: d(2026, 12, 11), yearly: false };
        assert!(s.add_date("!a", &f, "q", "$1", 1).unwrap());
        assert!(!s.add_date("!a", &f, "q", "$2", 2).unwrap());
        assert_eq!(s.drop_passed("2026-12-12").unwrap(), 1);
    }
}
