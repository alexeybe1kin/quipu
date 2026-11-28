//! When each message was sent, delivered and read, for the message Info sheet. Your messages: sent to the
//! platform, delivered to and read by each person (their read receipts carry the time). Their messages:
//! when it reached your server, when you read it, and whether they were told (no when you peeked).
//! Kept outside the rebuildable cache: Matrix keeps only the latest receipt per person, so these times
//! cannot be read back later.

use crate::App;
use crate::api::{Res, internal};
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use rusqlite::params;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS receipts(msg TEXT NOT NULL, user TEXT NOT NULL, kind TEXT NOT NULL,
  ts INTEGER NOT NULL, PRIMARY KEY(msg, user, kind));";

/// A receipt "read up to X" says nothing about when older messages were read, so it only dates messages
/// sent at most this long before it. Older ones show as read without a time.
const WINDOW_MS: i64 = 3 * 24 * 3600 * 1000;

impl Store {
    /// Records one moment, once (the first report wins).
    pub fn note(&self, msg: &str, user: &str, kind: &str, ts: i64) -> R<()> {
        self.0.execute("INSERT OR IGNORE INTO receipts(msg,user,kind,ts) VALUES(?1,?2,?3,?4)", params![msg, user, kind, ts])?;
        Ok(())
    }

    /// Someone read up to `event` at `ts`. `mine`: the owner's messages, read by `user`; else the others'
    /// messages, read by the owner (on any device).
    pub fn note_read_up_to(&self, room: &str, event: &str, user: &str, ts: i64, mine: bool) -> R<()> {
        let Some(upto) = self.0.query_row("SELECT ts FROM messages WHERE id=?1", [event], |r| r.get::<_, i64>(0)).ok() else { return Ok(()) };
        let (who, kind) = if mine { (user, "read") } else { ("", "seen") };
        self.0.execute(
            "INSERT OR IGNORE INTO receipts(msg,user,kind,ts) SELECT id, ?3, ?4, ?5 FROM messages
             WHERE room=?1 AND me=?6 AND sched=0 AND ts<=?2 AND ts>=?5-?7",
            params![room, upto, who, kind, ts, mine, WINDOW_MS],
        )?;
        Ok(())
    }

    /// The owner opened the chat in Quipu at `now`; `told`: a read receipt went to the other side.
    pub fn note_seen_room(&self, room: &str, now: i64, told: bool) -> R<()> {
        for kind in if told { &["seen", "told"][..] } else { &["seen"][..] } {
            self.0.execute(
                "INSERT OR IGNORE INTO receipts(msg,user,kind,ts) SELECT id, '', ?2, ?3 FROM messages
                 WHERE room=?1 AND me=0 AND ts<=?3 AND ts>=?3-?4",
                params![room, kind, now, WINDOW_MS],
            )?;
        }
        Ok(())
    }

    fn info(&self, room: &str, msg: &str, signer: &crate::media::Signer) -> R<Option<Info>> {
        let row = self.0.query_row("SELECT me, ts, read, status FROM messages WHERE id=?1 AND room=?2", params![msg, room],
            |r| Ok((r.get::<_, bool>(0)?, r.get::<_, i64>(1)?, r.get::<_, bool>(2)?, r.get::<_, i64>(3)?)));
        let Ok((me, ts, read, status)) = row else { return Ok(None) };
        let rows = self.0.prepare("SELECT user, kind, ts FROM receipts WHERE msg=?1")?
            .query_map([msg], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?
            .collect::<R<Vec<_>>>()?;
        let mut info = Info { me, at: ts, ..Default::default() };
        let mut people: BTreeMap<String, Person> = BTreeMap::new();
        for (user, kind, t) in rows {
            match kind.as_str() {
                "sent" => info.sent = Some(t),
                "got" => info.got = Some(t),
                "seen" => info.seen = Some(t),
                "told" => info.told = true,
                "delivered" => people.entry(user).or_default().delivered = Some(t),
                "read" => people.entry(user).or_default().read = Some(t),
                _ => {}
            }
        }
        for (user, p) in people.iter_mut() {
            let found = self.0.query_row("SELECT name, photo FROM members WHERE room=?1 AND user=?2", params![room, user],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))).ok();
            let (name, photo) = found.unwrap_or_else(|| (user.trim_start_matches('@').split(':').next().unwrap_or(user).to_string(), None));
            p.name = crate::sync::strip_platform_suffix(&name);
            p.photo = photo.and_then(|ph| signer.path(&ph, Some((64, 64))));
        }
        info.people = people.into_values().collect();
        if me {
            info.status = match (status, read) { (-1, _) => "failed", (_, true) => "read", (2, _) => "delivered", (1, _) => "sent", _ => "" }; // sent from the phone: no report
        }
        Ok(Some(info))
    }
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    me: bool,
    /// When it was sent (ms).
    at: i64,
    /// Your message, overall: "sent", "delivered", "read" or "failed" (none: sent elsewhere, no report).
    #[serde(skip_serializing_if = "str::is_empty")]
    status: &'static str,
    /// Your message reached the platform.
    #[serde(skip_serializing_if = "Option::is_none")]
    sent: Option<i64>,
    /// Their message reached your server.
    #[serde(skip_serializing_if = "Option::is_none")]
    got: Option<i64>,
    /// You read their message.
    #[serde(skip_serializing_if = "Option::is_none")]
    seen: Option<i64>,
    /// They got your read receipt for it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    told: bool,
    /// Your message: delivered to and read by each person.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    people: Vec<Person>,
}

#[derive(Serialize, Default)]
struct Person {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    photo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    delivered: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    read: Option<i64>,
}

/// GET /v1/chats/{id}/messages/{mid}/info
async fn info(State(app): State<Arc<App>>, Path((room, msg)): Path<(String, String)>) -> Res<Json<Info>> {
    app.store().info(&room, &msg, &app.signer).map_err(internal)?
        .map(Json).ok_or((StatusCode::NOT_FOUND, "No such message".into()))
}

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/chats/{id}/messages/{mid}/info", get(info)) }

#[cfg(test)]
mod tests {
    use crate::media::Signer;
    use crate::store::Store;
    use crate::store_msgs::NewEvent;
    use serde_json::json;

    #[test]
    fn dates_reads_and_deliveries() {
        let s = Store::open(":memory:").unwrap();
        let hi = json!({ "msgtype": "m.text", "body": "hi" });
        let now = 10 * 24 * 3600 * 1000;
        s.add_event(&NewEvent { room: "!r", id: "$old", ts: 1000, sender: "@me", me: true, content: &hi }, false).unwrap();
        s.add_event(&NewEvent { room: "!r", id: "$mine", ts: now - 60_000, sender: "@me", me: true, content: &hi }, false).unwrap();
        s.add_event(&NewEvent { room: "!r", id: "$theirs", ts: now - 30_000, sender: "@b", me: false, content: &hi }, false).unwrap();
        s.note("$mine", "", "sent", now - 59_000).unwrap();
        s.note("$mine", "@b", "delivered", now - 58_000).unwrap();
        s.note_read_up_to("!r", "$theirs", "@b", now, true).unwrap();
        s.note_read_up_to("!r", "$theirs", "@b", now + 5, true).unwrap(); // a later receipt does not move it
        s.note_seen_room("!r", now + 10, false).unwrap();
        let sig = Signer::new(&["a".repeat(24)]);
        let v = |id: &str| serde_json::to_value(s.info("!r", id, &sig).unwrap().unwrap()).unwrap();
        let mine = v("$mine");
        assert_eq!(mine["sent"], now - 59_000);
        assert_eq!((mine["people"][0]["name"].as_str(), mine["people"][0]["delivered"].as_i64(), mine["people"][0]["read"].as_i64()),
                   (Some("b"), Some(now - 58_000), Some(now)));
        assert!(v("$old")["people"].is_null(), "too old to date from a later receipt");
        let theirs = v("$theirs");
        assert_eq!((theirs["seen"].as_i64(), theirs["told"].as_bool()), (Some(now + 10), None));
        assert!(s.info("!other", "$mine", &sig).unwrap().is_none());
    }
}
