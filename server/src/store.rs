//! social-core's own SQLite store: rooms (one per chat), Quipu-side settings and small key-values
//! (modes, Matrix session, sync position). Messages, reactions and members: store_msgs.rs.
//! The store is a cache of Matrix plus the owner's settings: a new schema rebuilds the cache from Matrix.

use crate::media::Signer;
use crate::model::Chat;
use crate::when;
use rusqlite::{Connection, OptionalExtension, params};

pub struct Store(pub(crate) Connection);

/// Bump when the cache tables change; the cache is then dropped and refilled from Matrix.
const VERSION: i64 = 2;

const SCHEMA: &str = "
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, name TEXT NOT NULL, pf TEXT NOT NULL,
  prio INTEGER NOT NULL DEFAULT 0, muted INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
  unread INTEGER NOT NULL DEFAULT 0, last_ts INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);
";

/// The cache part (version 2): dropped and rebuilt when VERSION changes.
const CACHE: &str = "
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, room TEXT NOT NULL, ts INTEGER NOT NULL,
  sender TEXT NOT NULL DEFAULT '', me INTEGER NOT NULL, body TEXT NOT NULL, content TEXT, reply_to TEXT,
  read INTEGER NOT NULL DEFAULT 0, sched INTEGER NOT NULL DEFAULT 0,
  edited INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, status INTEGER NOT NULL DEFAULT 0, history TEXT);
CREATE INDEX IF NOT EXISTS messages_room_ts ON messages(room, ts);
CREATE TABLE IF NOT EXISTS reactions(id TEXT PRIMARY KEY, room TEXT NOT NULL, target TEXT NOT NULL,
  key TEXT NOT NULL, sender TEXT NOT NULL, me INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS reactions_target ON reactions(target);
CREATE TABLE IF NOT EXISTS votes(poll TEXT NOT NULL, sender TEXT NOT NULL, room TEXT NOT NULL, me INTEGER NOT NULL,
  answers TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(poll, sender));
CREATE TABLE IF NOT EXISTS members(room TEXT NOT NULL, user TEXT NOT NULL, name TEXT NOT NULL, photo TEXT, PRIMARY KEY(room, user));
";

pub(crate) type R<T> = rusqlite::Result<T>;

#[derive(Clone, Copy)]
pub enum Setting { Muted, Prio, Hidden, AiOff, DndPass, NoReceipts, ScamHidden }

/// How far the owner trusts the person in a one-to-one chat (scam.rs, guard.rs).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Trust { None, Trusted, Careful }

impl Trust {
    pub fn parse(s: &str) -> Option<Self> {
        match s { "none" => Some(Self::None), "trusted" => Some(Self::Trusted), "careful" => Some(Self::Careful), _ => None }
    }
    fn stored(self) -> Option<&'static str> {
        match self { Self::None => None, Self::Trusted => Some("trusted"), Self::Careful => Some("careful") }
    }
}

/// What a room looks like in Matrix right now (from its state).
pub struct RoomInfo<'a> { pub name: &'a str, pub pf: &'a str, pub photo: Option<&'a str>, pub group: bool,
    /// In a one-to-one chat: the other person's account.
    pub peer: Option<&'a str> }

impl Store {
    pub fn open(path: &str) -> R<Self> {
        let c = Connection::open(path)?;
        c.execute_batch(SCHEMA)?;
        c.execute_batch(crate::people::SCHEMA)?;
        c.execute_batch(crate::photos::SCHEMA)?;
        c.execute_batch(crate::receipts::SCHEMA)?;
        c.execute_batch(crate::push::SCHEMA)?;
        c.execute_batch(crate::lists::SCHEMA)?;
        c.execute_batch(crate::scam::SCHEMA)?;
        c.execute_batch(crate::emergency::SCHEMA)?;
        c.execute_batch(crate::matches::SCHEMA)?;
        c.execute_batch(crate::streak::SCHEMA)?;
        c.execute_batch(crate::saved::SCHEMA)?;
        c.execute_batch(crate::dates::SCHEMA)?;
        c.execute_batch(crate::lookup::SCHEMA)?;
        c.execute_batch(crate::about::SCHEMA)?;
        c.execute_batch(crate::address_book::SCHEMA)?;
        let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version < VERSION {
            c.execute_batch("DROP TABLE IF EXISTS messages; DROP TABLE IF EXISTS reactions; DROP TABLE IF EXISTS members;
                             DELETE FROM kv WHERE k='sync_since'; UPDATE rooms SET unread=0;")?;
            for col in ["photo TEXT", "grp INTEGER NOT NULL DEFAULT 0", "backfilled INTEGER NOT NULL DEFAULT 0", "peer TEXT"] {
                let _ = c.execute(&format!("ALTER TABLE rooms ADD COLUMN {col}"), []); // already there is fine
            }
            c.execute("UPDATE rooms SET backfilled=0", [])?;
        }
        c.execute_batch(CACHE)?;
        // Added after version 2: how far one of our messages got on the platform (see store_msgs::Status).
        let _ = c.execute("ALTER TABLE messages ADD COLUMN status INTEGER NOT NULL DEFAULT 0", []);
        // Earlier texts of an edited message, oldest first (JSON list).
        let _ = c.execute("ALTER TABLE messages ADD COLUMN history TEXT", []);
        let _ = c.execute("ALTER TABLE members ADD COLUMN photo TEXT", []); // their profile photo (mxc)
        let _ = c.execute("ALTER TABLE rooms ADD COLUMN peer TEXT", []); // the other person in a one-to-one chat
        let _ = c.execute("ALTER TABLE rooms ADD COLUMN archived INTEGER NOT NULL DEFAULT 0", []); // see archive.rs
        // The owner's per-chat switches (AI off, let through Do not disturb, no read receipts) and the newest
        // message time the emergency check has rated (emergency.rs). "Already there" errors are fine.
        // scam_hidden: the owner hid this chat's scam check from Home.
        for col in ["ai_off", "dnd_pass", "no_receipts", "em_rated", "scam_hidden"] {
            let _ = c.execute(&format!("ALTER TABLE rooms ADD COLUMN {col} INTEGER NOT NULL DEFAULT 0"), []);
        }
        // How far the owner trusts this person: NULL (not set), 'trusted' or 'careful'.
        let _ = c.execute("ALTER TABLE rooms ADD COLUMN trust TEXT", []);
        c.execute_batch(&format!("PRAGMA user_version={VERSION}"))?;
        Ok(Self(c))
    }

    pub fn get(&self, k: &str) -> R<Option<String>> {
        self.0.query_row("SELECT v FROM kv WHERE k=?1", [k], |r| r.get(0)).optional()
    }
    pub fn set(&self, k: &str, v: &str) -> R<()> {
        self.0.execute("INSERT INTO kv(k,v) VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET v=excluded.v", [k, v]).map(|_| ())
    }

    /// Adds a room or refreshes what Matrix says about it (the owner's settings are kept).
    pub fn upsert_room(&self, id: &str, info: &RoomInfo) -> R<()> {
        self.0.execute(
            "INSERT INTO rooms(id,name,pf,photo,grp,peer) VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, pf=excluded.pf, photo=excluded.photo, grp=excluded.grp, peer=excluded.peer",
            params![id, info.name, info.pf, info.photo, info.group, info.peer],
        ).map(|_| ())
    }
    pub fn has_room(&self, id: &str) -> R<bool> {
        self.0.query_row("SELECT 1 FROM rooms WHERE id=?1 AND hidden=0", [id], |_| Ok(())).optional().map(|o| o.is_some())
    }
    pub fn room_pf(&self, room: &str) -> R<Option<String>> {
        self.0.query_row("SELECT pf FROM rooms WHERE id=?1", [room], |r| r.get(0)).optional()
    }
    pub fn rooms(&self) -> R<Vec<String>> {
        self.0.prepare("SELECT id FROM rooms WHERE hidden=0")?.query_map([], |r| r.get(0))?.collect()
    }
    /// Rooms whose recent history has not been loaded from Matrix yet.
    pub fn not_backfilled(&self) -> R<Vec<String>> {
        self.0.prepare("SELECT id FROM rooms WHERE hidden=0 AND backfilled=0")?.query_map([], |r| r.get(0))?.collect()
    }
    /// Loads a room's recent history again (Matrix skipped part of it, or at start to fill any gap).
    pub fn rescan(&self, room: Option<&str>) -> R<()> {
        match room {
            Some(r) => self.0.execute("UPDATE rooms SET backfilled=0 WHERE id=?1", [r]),
            None => self.0.execute("UPDATE rooms SET backfilled=0", []),
        }.map(|_| ())
    }
    pub fn set_backfilled(&self, room: &str) -> R<()> {
        self.0.execute("UPDATE rooms SET backfilled=1 WHERE id=?1", [room]).map(|_| ())
    }

    /// The owner read the chat. Returns the newest incoming message, for the read receipt.
    pub fn mark_room_read(&self, room: &str) -> R<Option<String>> {
        self.0.execute("UPDATE rooms SET unread=0 WHERE id=?1", [room])?;
        self.0.query_row("SELECT id FROM messages WHERE room=?1 AND me=0 AND sched=0 AND deleted=0 ORDER BY ts DESC LIMIT 1", [room], |r| r.get(0)).optional()
    }

    /// Changes one Quipu-side setting; `false` when the room is unknown.
    pub fn set_flag(&self, room: &str, setting: Setting, value: i64) -> R<bool> {
        let sql = match setting {
            Setting::Muted => "UPDATE rooms SET muted=?2 WHERE id=?1",
            Setting::Prio => "UPDATE rooms SET prio=?2 WHERE id=?1",
            Setting::Hidden => "UPDATE rooms SET hidden=?2 WHERE id=?1",
            Setting::AiOff => "UPDATE rooms SET ai_off=?2 WHERE id=?1",
            Setting::DndPass => "UPDATE rooms SET dnd_pass=?2 WHERE id=?1",
            Setting::NoReceipts => "UPDATE rooms SET no_receipts=?2 WHERE id=?1",
            Setting::ScamHidden => "UPDATE rooms SET scam_hidden=?2 WHERE id=?1",
        };
        Ok(self.0.execute(sql, params![room, value])? > 0)
    }

    /// Sets how far the owner trusts the person (`Trust::None` clears it); `false` when the room is unknown.
    pub fn set_trust(&self, room: &str, trust: Trust) -> R<bool> {
        Ok(self.0.execute("UPDATE rooms SET trust=?2 WHERE id=?1", params![room, trust.stored()])? > 0)
    }

    /// Rooms the owner switched AI off for: Ask AI and the emergency check never read them.
    pub fn ai_off_rooms(&self) -> R<Vec<String>> {
        self.0.prepare("SELECT id FROM rooms WHERE ai_off=1")?.query_map([], |r| r.get(0))?.collect()
    }

    /// One room as a chat (merge.rs puts a linked person's rooms together).
    pub(crate) fn room_chat(&self, room: &str, signer: &Signer) -> R<Option<Chat>> {
        type Row = (String, String, i64, bool, i64, i64, Option<String>, bool, Option<String>, bool, [bool; 4], Option<String>);
        let row: Option<Row> = self.0.query_row(
            "SELECT name,pf,prio,muted,unread,last_ts,photo,grp,peer,archived,ai_off,dnd_pass,no_receipts,scam_hidden,trust FROM rooms WHERE id=?1 AND hidden=0",
            [room],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?,
                [r.get(10)?, r.get(11)?, r.get(12)?, r.get(13)?], r.get(14)?)),
        ).optional()?;
        let Some((name, pf, prio, muted, unread, last, photo, group, peer, archived, [ai_off, dnd_pass, no_receipts, scam_hidden], trust)) = row
        else { return Ok(None) };
        let trust = trust.filter(|t| !t.is_empty());
        let msgs = self.messages(room, &pf, group, signer)?;
        let time = if last > 0 { when::label(last, chrono::Local::now()) } else { String::new() };
        let chosen = match &peer { Some(u) if !group => self.main_photo(u)?, _ => None }; // photos.rs
        let photo = chosen.or(photo).and_then(|p| signer.path(&p, Some((96, 96))));
        let (saved, given) = if group { (false, None) } else { self.contact_in(room, peer.as_deref())? }; // address_book.rs
        let name = given.unwrap_or(name);
        let em_reason = self.open_emergency(room, when::now_ms())?;
        Ok(Some(Chat { id: room.to_string(), name, pf, photo, saved, group, peer, prio, time, unread, muted, archived, msgs, pfs: vec![], rooms: vec![],
            ai_off, dnd_pass, no_receipts, trust, scam_hidden, flag: em_reason.as_ref().map(|_| "em".to_string()), em_reason }))
    }
}
