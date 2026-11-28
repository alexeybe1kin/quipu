//! social-core's own SQLite store: rooms (one per chat in stage 1), messages, Quipu-side settings,
//! scheduled messages and small key-values (modes, Matrix session, sync position).

use crate::model::{Chat, Message};
use crate::when;
use rusqlite::{Connection, OptionalExtension, params};

pub struct Store(Connection);

const SCHEMA: &str = "
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, name TEXT NOT NULL, pf TEXT NOT NULL,
  prio INTEGER NOT NULL DEFAULT 0, muted INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
  unread INTEGER NOT NULL DEFAULT 0, last_ts INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, room TEXT NOT NULL, ts INTEGER NOT NULL,
  me INTEGER NOT NULL, body TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, sched INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS messages_room_ts ON messages(room, ts);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);
";

/// How many recent messages a chat carries.
const RECENT: i64 = 50;

type R<T> = rusqlite::Result<T>;

#[derive(Clone, Copy)]
pub enum Setting { Muted, Prio, Hidden }

impl Store {
    pub fn open(path: &str) -> R<Self> {
        let c = Connection::open(path)?;
        c.execute_batch(SCHEMA)?;
        Ok(Self(c))
    }

    pub fn get(&self, k: &str) -> R<Option<String>> {
        self.0.query_row("SELECT v FROM kv WHERE k=?1", [k], |r| r.get(0)).optional()
    }
    pub fn set(&self, k: &str, v: &str) -> R<()> {
        self.0.execute("INSERT INTO kv(k,v) VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET v=excluded.v", [k, v]).map(|_| ())
    }

    /// Adds a room or refreshes its name and platform (settings are kept).
    pub fn upsert_room(&self, id: &str, name: &str, pf: &str) -> R<()> {
        self.0.execute(
            "INSERT INTO rooms(id,name,pf) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET name=excluded.name, pf=excluded.pf",
            [id, name, pf],
        ).map(|_| ())
    }
    pub fn has_room(&self, id: &str) -> R<bool> {
        self.0.query_row("SELECT 1 FROM rooms WHERE id=?1 AND hidden=0", [id], |_| Ok(())).optional().map(|o| o.is_some())
    }
    pub fn room_pf(&self, room: &str) -> R<Option<String>> {
        self.0.query_row("SELECT pf FROM rooms WHERE id=?1", [room], |r| r.get(0)).optional()
    }

    /// Stores a message once; `false` when it was already there (for example our own echo).
    pub fn add_message(&self, room: &str, id: &str, ts: i64, me: bool, body: &str, sched: bool) -> R<bool> {
        let n = self.0.execute(
            "INSERT OR IGNORE INTO messages(id,room,ts,me,body,sched) VALUES(?1,?2,?3,?4,?5,?6)",
            params![id, room, ts, me, body, sched],
        )?;
        if n > 0 && !sched {
            // Answering a chat means it has been read.
            let sql = if me { "UPDATE rooms SET last_ts=max(last_ts,?2), unread=0 WHERE id=?1" }
                      else { "UPDATE rooms SET last_ts=max(last_ts,?2), unread=unread+1 WHERE id=?1" };
            self.0.execute(sql, params![room, ts])?;
        }
        Ok(n > 0)
    }
    pub fn remove_message(&self, id: &str) -> R<()> {
        self.0.execute("DELETE FROM messages WHERE id=?1", [id]).map(|_| ())
    }

    /// The other side read up to `event_id`: marks my earlier messages read and returns their ids.
    pub fn read_up_to(&self, room: &str, event_id: &str) -> R<Vec<String>> {
        let ts: Option<i64> = self.0.query_row("SELECT ts FROM messages WHERE id=?1", [event_id], |r| r.get(0)).optional()?;
        let Some(ts) = ts else { return Ok(vec![]) };
        let ids = self.0.prepare("SELECT id FROM messages WHERE room=?1 AND me=1 AND read=0 AND sched=0 AND ts<=?2")?
            .query_map(params![room, ts], |r| r.get(0))?.collect::<R<Vec<String>>>()?;
        self.0.execute("UPDATE messages SET read=1 WHERE room=?1 AND me=1 AND sched=0 AND ts<=?2", params![room, ts])?;
        Ok(ids)
    }

    /// The owner read the chat. Returns the newest incoming message, for the read receipt.
    pub fn mark_room_read(&self, room: &str) -> R<Option<String>> {
        self.0.execute("UPDATE rooms SET unread=0 WHERE id=?1", [room])?;
        self.0.query_row("SELECT id FROM messages WHERE room=?1 AND me=0 AND sched=0 ORDER BY ts DESC LIMIT 1", [room], |r| r.get(0)).optional()
    }

    /// Changes one Quipu-side setting; `false` when the room is unknown.
    pub fn set_flag(&self, room: &str, setting: Setting, value: i64) -> R<bool> {
        let sql = match setting {
            Setting::Muted => "UPDATE rooms SET muted=?2 WHERE id=?1",
            Setting::Prio => "UPDATE rooms SET prio=?2 WHERE id=?1",
            Setting::Hidden => "UPDATE rooms SET hidden=?2 WHERE id=?1",
        };
        Ok(self.0.execute(sql, params![room, value])? > 0)
    }

    fn messages(&self, room: &str, pf: &str) -> R<Vec<Message>> {
        let now = chrono::Local::now();
        let pf = (pf != "mx").then(|| pf.to_string());
        let mut q = self.0.prepare(
            "SELECT id,ts,me,body,read,sched FROM (SELECT * FROM messages WHERE room=?1 ORDER BY sched, ts DESC LIMIT ?2) ORDER BY sched, ts",
        )?;
        q.query_map(params![room, RECENT], |r| {
            let (ts, sched): (i64, bool) = (r.get(1)?, r.get(5)?);
            Ok(Message {
                id: r.get(0)?,
                at: if sched { when::due_label(ts, now) } else { when::label(ts, now) },
                t: crate::model::shown_text(&r.get::<_, String>(3)?), me: r.get(2)?, read: r.get(4)?, sched, pf: pf.clone(),
            })
        })?.collect()
    }

    pub fn chat(&self, room: &str) -> R<Option<Chat>> {
        let row: Option<(String, String, i64, bool, i64, i64)> = self.0.query_row(
            "SELECT name,pf,prio,muted,unread,last_ts FROM rooms WHERE id=?1 AND hidden=0", [room],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        ).optional()?;
        let Some((name, pf, prio, muted, unread, last)) = row else { return Ok(None) };
        let msgs = self.messages(room, &pf)?;
        let time = if last > 0 { when::label(last, chrono::Local::now()) } else { String::new() };
        Ok(Some(Chat { id: room.to_string(), name, pf, prio, time, unread, muted, msgs }))
    }

    pub fn chats(&self) -> R<Vec<Chat>> {
        let ids = self.0.prepare("SELECT id FROM rooms WHERE hidden=0 ORDER BY last_ts DESC")?
            .query_map([], |r| r.get::<_, String>(0))?.collect::<R<Vec<_>>>()?;
        ids.iter().filter_map(|id| self.chat(id).transpose()).collect()
    }

    /// Scheduled messages that are due: (id, room, text).
    pub fn due(&self, now_ms: i64) -> R<Vec<(String, String, String)>> {
        self.0.prepare("SELECT id,room,body FROM messages WHERE sched=1 AND ts<=?1")?
            .query_map([now_ms], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stores_messages_unread_and_receipts() {
        let s = Store::open(":memory:").unwrap();
        s.upsert_room("!a", "Maya", "mx").unwrap();
        assert!(s.add_message("!a", "$1", 1000, false, "hi", false).unwrap());
        assert!(!s.add_message("!a", "$1", 1000, false, "hi", false).unwrap()); // echo ignored
        assert_eq!(s.chat("!a").unwrap().unwrap().unread, 1);
        assert_eq!(s.mark_room_read("!a").unwrap().as_deref(), Some("$1"));
        s.add_message("!a", "$2", 2000, true, "yo", false).unwrap();
        s.add_message("!a", "$3", 3000, false, "ok", false).unwrap();
        assert_eq!(s.read_up_to("!a", "$3").unwrap(), vec!["$2".to_string()]);
        let c = s.chat("!a").unwrap().unwrap();
        assert_eq!(c.msgs.len(), 3);
        assert!(c.msgs[1].read && c.msgs[1].me);
        s.add_message("!a", "sched-1", 5000, true, "later", true).unwrap();
        assert_eq!(s.due(4000).unwrap().len(), 0);
        assert_eq!(s.due(6000).unwrap().len(), 1);
        assert!(s.chat("!a").unwrap().unwrap().msgs.last().unwrap().sched);
        s.set_flag("!a", Setting::Hidden, 1).unwrap();
        assert!(s.chats().unwrap().is_empty());
    }
}
