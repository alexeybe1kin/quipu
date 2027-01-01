//! Messages, reactions, edits, deletions and member names in social-core's store (see store.rs).
//! A message keeps its Matrix event content as JSON; msgview.rs turns it into what the app shows.

use crate::media::Signer;
use crate::model::Message;
use crate::msgview::{self, Row};
use crate::store::{R, Store};
use rusqlite::{OptionalExtension, params};
use serde_json::Value;
use std::collections::HashMap;

/// How many recent messages a chat carries.
const RECENT: i64 = 60;
const COLS: &str = "id,ts,me,sender,body,content,reply_to,read,sched,edited,deleted,status,history";

/// A new Matrix event for the store.
pub struct NewEvent<'a> { pub room: &'a str, pub id: &'a str, pub ts: i64, pub sender: &'a str, pub me: bool, pub content: &'a Value }

fn row(r: &rusqlite::Row) -> R<Row> {
    Ok(Row {
        id: r.get(0)?, ts: r.get(1)?, me: r.get(2)?, sender: r.get(3)?, body: r.get(4)?,
        content: r.get::<_, Option<String>>(5)?.and_then(|c| serde_json::from_str(&c).ok()),
        reply_to: r.get(6)?, read: r.get(7)?, sched: r.get(8)?, edited: r.get(9)?, deleted: r.get(10)?, status: r.get(11)?,
        history: r.get::<_, Option<String>>(12)?.and_then(|h| serde_json::from_str(&h).ok()).unwrap_or_default(),
    })
}

impl Store {
    /// Stores a message event once; `false` when it was already there (for example our own echo).
    /// `live`: it just arrived (counts as unread), as opposed to history loaded later.
    pub fn add_event(&self, e: &NewEvent, live: bool) -> R<bool> {
        let body = e.content["body"].as_str().unwrap_or_default();
        let reply = e.content["m.relates_to"]["m.in_reply_to"]["event_id"].as_str();
        let n = self.0.execute(
            "INSERT OR IGNORE INTO messages(id,room,ts,sender,me,body,content,reply_to) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![e.id, e.room, e.ts, e.sender, e.me, body, e.content.to_string(), reply],
        )?;
        if n > 0 { self.bump(e.room, e.ts, e.me, live && e.content["msgtype"] != "m.notice")? }
        if n > 0 && live && !e.me { self.note(e.id, "", "got", crate::when::now_ms())? } // reached your server
        Ok(n > 0)
    }

    /// A plain text message scheduled by the owner (sent later by the scheduler).
    pub fn add_message(&self, room: &str, id: &str, ts: i64, me: bool, body: &str, sched: bool) -> R<bool> {
        let n = self.0.execute(
            "INSERT OR IGNORE INTO messages(id,room,ts,me,body,sched) VALUES(?1,?2,?3,?4,?5,?6)",
            params![id, room, ts, me, body, sched],
        )?;
        if n > 0 && !sched { self.bump(room, ts, me, true)? }
        Ok(n > 0)
    }

    /// A message we just sent: stored with its content, so the reply quote shows at once.
    pub fn add_sent(&self, room: &str, id: &str, ts: i64, sender: &str, content: &Value) -> R<bool> {
        self.add_event(&NewEvent { room, id, ts, sender, me: true, content }, true)
    }

    fn bump(&self, room: &str, ts: i64, me: bool, unread: bool) -> R<()> {
        // Answering a chat means it has been read.
        let sql = if me { "UPDATE rooms SET last_ts=max(last_ts,?2), unread=0 WHERE id=?1" }
                  else if unread { "UPDATE rooms SET last_ts=max(last_ts,?2), unread=unread+1 WHERE id=?1" }
                  else { "UPDATE rooms SET last_ts=max(last_ts,?2) WHERE id=?1" };
        self.0.execute(sql, params![room, ts]).map(|_| ())
    }

    /// A vote on a poll; a voter's newer vote replaces their older one. Returns whether anything changed.
    pub fn add_vote(&self, room: &str, poll: &str, sender: &str, me: bool, answers: &[String], ts: i64) -> R<bool> {
        let n = self.0.execute(
            "INSERT INTO votes(poll,sender,room,me,answers,ts) VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(poll,sender) DO UPDATE SET answers=excluded.answers, ts=excluded.ts WHERE excluded.ts>=votes.ts",
            params![poll, sender, room, me, serde_json::to_string(answers).unwrap_or_default(), ts],
        )?;
        Ok(n > 0)
    }

    /// Drops a message still waiting to be sent. False when it is not queued in that room (already sent, or unknown).
    pub fn remove_scheduled(&self, room: &str, id: &str) -> R<bool> {
        Ok(self.0.execute("DELETE FROM messages WHERE id=?1 AND room=?2 AND sched=1", params![id, room])? > 0)
    }

    pub fn remove_message(&self, id: &str) -> R<()> {
        self.0.execute("DELETE FROM messages WHERE id=?1", [id]).map(|_| ())
    }

    /// Stickers other people sent in chats the owner can see, newest first: (message id, content, time).
    pub fn seen_stickers(&self, limit: u32) -> R<Vec<(String, Value, i64)>> {
        let mut q = self.0.prepare(
            "SELECT m.id, m.content, m.ts FROM messages m JOIN rooms r ON r.id = m.room
             WHERE m.me=0 AND m.deleted=0 AND m.sched=0 AND r.hidden=0 AND m.content LIKE '%m.sticker%'
             ORDER BY m.ts DESC LIMIT ?1")?;
        let rows = q.query_map([limit], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, content, ts) = row?;
            if let Ok(c) = serde_json::from_str::<Value>(&content) && c["_t"] == "m.sticker" { out.push((id, c, ts)) }
        }
        Ok(out)
    }

    /// A message as it reads now (edits applied), for forwarding: its room and Matrix content.
    /// None when it is unknown, deleted or still waiting to be sent.
    pub fn current_content(&self, id: &str) -> R<Option<(String, Value)>> {
        let found: Option<(String, Option<String>, String)> = self.0.query_row(
            "SELECT room, content, body FROM messages WHERE id=?1 AND deleted=0 AND sched=0", [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ).optional()?;
        Ok(found.map(|(room, content, body)| {
            let content = content.and_then(|c| serde_json::from_str(&c).ok()).unwrap_or_else(|| crate::matrix::text_content(&body, None));
            (room, content)
        }))
    }

    /// An edit (m.replace): the new content replaces the old, the reply link stays. Returns the room.
    pub fn edit(&self, target: &str, new_content: &Value) -> R<Option<String>> {
        type Old = (String, Option<String>, String, Option<String>);
        let old: Option<Old> = self.0.query_row(
            "SELECT room, content, body, history FROM messages WHERE id=?1 AND deleted=0", [target],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        ).optional()?;
        let Some((room, old, old_body, history)) = old else { return Ok(None) };
        let mut content = new_content.clone();
        if let Some(t) = old.and_then(|o| serde_json::from_str::<Value>(&o).ok()).and_then(|o| o.get("_t").cloned()) {
            content["_t"] = t; // keeps "m.sticker"
        }
        let body = content["body"].as_str().unwrap_or_default().to_string();
        // The owner keeps what it said before (the same edit arriving twice adds nothing).
        let mut history: Vec<String> = history.and_then(|h| serde_json::from_str(&h).ok()).unwrap_or_default();
        if old_body != body && history.last() != Some(&old_body) { history.push(old_body) }
        self.0.execute("UPDATE messages SET content=?2, body=?3, edited=1, history=?4 WHERE id=?1",
                       params![target, content.to_string(), body, serde_json::to_string(&history).unwrap_or_default()])?;
        Ok(Some(room))
    }

    /// Stores a reaction once; `false` when it was already there.
    pub fn add_reaction(&self, id: &str, room: &str, target: &str, key: &str, sender: &str, me: bool) -> R<bool> {
        let n = self.0.execute(
            "INSERT OR IGNORE INTO reactions(id,room,target,key,sender,me) VALUES(?1,?2,?3,?4,?5,?6)",
            params![id, room, target, key, sender, me],
        )?;
        Ok(n > 0)
    }

    /// The owner's own reaction `key` on `target`, if any (to take it back).
    pub fn own_reaction(&self, target: &str, key: &str) -> R<Option<String>> {
        self.0.query_row("SELECT id FROM reactions WHERE target=?1 AND key=?2 AND me=1", params![target, key], |r| r.get(0)).optional()
    }

    /// A redaction: removes a reaction, or marks a message deleted. Returns (room, message id to refresh).
    pub fn redact(&self, id: &str) -> R<Option<(String, String)>> {
        let reaction: Option<(String, String)> = self.0.query_row(
            "SELECT room, target FROM reactions WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)),
        ).optional()?;
        if let Some(hit) = reaction {
            self.0.execute("DELETE FROM reactions WHERE id=?1", [id])?;
            return Ok(Some(hit));
        }
        // What it said stays in the owner's own copy, shown as deleted.
        if self.0.execute("UPDATE messages SET deleted=1 WHERE id=?1", [id])? == 0 { return Ok(None) }
        let room: String = self.0.query_row("SELECT room FROM messages WHERE id=?1", [id], |r| r.get(0))?;
        Ok(Some((room, id.to_string())))
    }

    /// The other side read up to `event_id`: marks my earlier messages read and returns their ids.
    /// The bridge reported how far one of our messages got (sent to the platform, delivered, failed).
    /// Only moves forward, except to failed. Returns the room when it changed.
    pub fn set_status(&self, id: &str, status: i64) -> R<Option<String>> {
        let n = self.0.execute("UPDATE messages SET status=?2 WHERE id=?1 AND me=1 AND (status<?2 OR ?2<0) AND status>=0", params![id, status])?;
        if n == 0 { return Ok(None) }
        self.0.query_row("SELECT room FROM messages WHERE id=?1", [id], |r| r.get(0)).optional()
    }

    pub fn read_up_to(&self, room: &str, event_id: &str) -> R<Vec<String>> {
        let ts: Option<i64> = self.0.query_row("SELECT ts FROM messages WHERE id=?1", [event_id], |r| r.get(0)).optional()?;
        let Some(ts) = ts else { return Ok(vec![]) };
        let ids = self.0.prepare("SELECT id FROM messages WHERE room=?1 AND me=1 AND read=0 AND sched=0 AND ts<=?2")?
            .query_map(params![room, ts], |r| r.get(0))?.collect::<R<Vec<String>>>()?;
        self.0.execute("UPDATE messages SET read=1 WHERE room=?1 AND me=1 AND sched=0 AND ts<=?2", params![room, ts])?;
        Ok(ids)
    }

    /// Scheduled messages that are due: (id, room, text).
    pub fn due(&self, now_ms: i64) -> R<Vec<(String, String, String)>> {
        self.0.prepare("SELECT id,room,body FROM messages WHERE sched=1 AND ts<=?1")?
            .query_map([now_ms], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect()
    }

    /// Replaces a room's member list: (user id, display name).
    /// A room's members: (user, name, photo mxc).
    pub fn set_members(&self, room: &str, members: &[(String, String, Option<String>)]) -> R<()> {
        self.0.execute("DELETE FROM members WHERE room=?1", [room])?;
        let mut q = self.0.prepare("INSERT OR REPLACE INTO members(room,user,name,photo) VALUES(?1,?2,?3,?4)")?;
        for (u, n, p) in members { q.execute(params![room, u, n, p])?; }
        Ok(())
    }

    /// The one-to-one chat with `user`: a room that is not a group and that they are in.
    pub fn dm_with(&self, user: &str) -> R<Option<String>> {
        self.0.query_row(
            "SELECT id FROM rooms WHERE hidden=0 AND grp=0 AND peer=?1 ORDER BY last_ts DESC LIMIT 1", [user], |r| r.get(0),
        ).optional()
    }

    /// One message as the app shows it (after an edit, a reaction or a deletion), with its room.
    pub fn message(&self, id: &str, signer: &Signer) -> R<Option<(String, Message)>> {
        let room: Option<String> = self.0.query_row("SELECT room FROM messages WHERE id=?1", [id], |r| r.get(0)).optional()?;
        let Some(room) = room else { return Ok(None) };
        let r = self.0.query_row(&format!("SELECT {COLS} FROM messages WHERE id=?1"), [id], row)?;
        let (pf, group): (String, bool) = self.0.query_row("SELECT pf, grp FROM rooms WHERE id=?1", [&room], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let m = self.build(&room, &pf, group, vec![r], signer)?.pop();
        Ok(m.map(|m| (room, m)))
    }

    pub(crate) fn messages(&self, room: &str, pf: &str, group: bool, signer: &Signer) -> R<Vec<Message>> {
        let rows = self.0.prepare(&format!(
            "SELECT {COLS} FROM (SELECT * FROM messages WHERE room=?1 ORDER BY sched, ts DESC LIMIT ?2) ORDER BY sched, ts",
        ))?.query_map(params![room, RECENT], row)?.collect::<R<Vec<_>>>()?;
        self.build(room, pf, group, rows, signer)
    }

    fn build(&self, room: &str, pf: &str, group: bool, rows: Vec<Row>, signer: &Signer) -> R<Vec<Message>> {
        let photos: HashMap<String, String> = self.0.prepare(
            // The owner's own photo of someone goes before the one from the app (photos.rs).
            "SELECT m.user, coalesce((SELECT p.mxc FROM accounts a JOIN person_photos p ON p.person=a.person AND p.main=1 WHERE a.user=m.user), m.photo) AS face
             FROM members m WHERE m.room=?1 AND face IS NOT NULL")?
            .query_map([room], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        let names: HashMap<String, String> = self.0.prepare("SELECT user, name FROM members WHERE room=?1")?
            .query_map([room], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        let people: HashMap<String, String> = self.0.prepare(
            "SELECT a.user, p.name FROM accounts a JOIN people p ON p.id=a.person WHERE a.user IN (SELECT user FROM members WHERE room=?1)")?
            .query_map([room], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        let mut reacts: HashMap<String, Vec<(String, i64, bool)>> = HashMap::new();
        let mut q = self.0.prepare("SELECT target, key, count(*), max(me) FROM reactions WHERE room=?1 GROUP BY target, key ORDER BY min(rowid)")?;
        for r in q.query_map([room], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))? {
            let (target, k, n, me) = r?;
            reacts.entry(target).or_default().push((k, n, me));
        }
        let mut votes: HashMap<String, Vec<crate::poll::Vote>> = HashMap::new();
        let mut q = self.0.prepare("SELECT poll, answers, me, sender FROM votes WHERE room=?1 ORDER BY ts")?;
        for r in q.query_map([room], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get(2)?, r.get::<_, String>(3)?)))? {
            let (poll, answers, me, sender) = r?;
            let name = msgview::name_of(&sender, &names);
            votes.entry(poll).or_default().push((serde_json::from_str(&answers).unwrap_or_default(), me, name));
        }
        let mut replies = HashMap::new();
        for id in rows.iter().filter_map(|r| r.reply_to.clone()) {
            let hit = self.0.query_row(&format!("SELECT {COLS} FROM messages WHERE id=?1"), [&id], row).optional()?;
            if let Some(hit) = hit { replies.insert(id, hit); }
        }
        let ctx = msgview::Ctx { signer, pf: (pf != "mx").then(|| pf.to_string()), group, names: &names, people: &people, photos: &photos, reacts: &reacts, votes: &votes, replies: &replies, now: chrono::Local::now() };
        let mut out: Vec<Message> = rows.iter().map(|r| msgview::build(r, &ctx)).collect();
        for m in out.iter_mut().filter(|m| m.media.as_ref().is_some_and(|x| matches!(x.kind, "voice" | "audio"))) {
            m.words = self.get(&crate::transcript::cache_key(&m.id))?.and_then(|w| serde_json::from_str(&w).ok());
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use crate::media::Signer;
    use crate::store::{RoomInfo, Setting, Store};
    use super::NewEvent;
    use serde_json::json;

    #[test]
    fn stores_messages_edits_reactions_and_deletions() {
        let s = Store::open(":memory:").unwrap();
        let sig = Signer::new(&["k".repeat(24)]);
        s.upsert_room("!a", &RoomInfo { name: "Maya", pf: "wa", photo: None, group: false, peer: None }).unwrap();
        let hi = json!({ "msgtype": "m.text", "body": "hi" });
        let ev = |id, ts, me, content| NewEvent { room: "!a", id, ts, sender: if me { "@me:h" } else { "@maya:h" }, me, content };
        assert!(s.add_event(&ev("$1", 1000, false, &hi), true).unwrap());
        assert!(!s.add_event(&ev("$1", 1000, false, &hi), true).unwrap()); // echo ignored
        assert_eq!(s.chat("!a", &sig).unwrap().unwrap().unread, 1);
        assert_eq!(s.mark_room_read("!a").unwrap().as_deref(), Some("$1"));
        let reply = json!({ "msgtype": "m.text", "body": "yo", "m.relates_to": { "m.in_reply_to": { "event_id": "$1" } } });
        s.add_event(&ev("$2", 2000, true, &reply), true).unwrap();
        s.add_event(&ev("$3", 3000, false, &json!({ "msgtype": "m.text", "body": "ok" })), true).unwrap();
        assert_eq!(s.read_up_to("!a", "$3").unwrap(), vec!["$2".to_string()]);
        assert_eq!(s.set_status("$2", 2).unwrap().as_deref(), Some("!a"));
        assert_eq!(s.set_status("$2", 1).unwrap(), None); // never moves back
        s.add_reaction("$r", "!a", "$2", "👍", "@maya:h", false).unwrap();
        s.edit("$3", &json!({ "msgtype": "m.text", "body": "okay" })).unwrap();
        let c = s.chat("!a", &sig).unwrap().unwrap();
        assert_eq!(c.msgs.len(), 3);
        assert!(c.msgs[1].read && c.msgs[1].me);
        assert_eq!(c.msgs[1].reply.as_ref().unwrap().t, "hi");
        assert_eq!(c.msgs[1].reacts[0].k, "👍");
        assert!(c.msgs[2].edited && c.msgs[2].t == "okay");
        let first = c.msgs[2].was.first().cloned().unwrap_or_default();
        assert!(!first.is_empty() && first != "okay"); // the text before the edit is kept
        assert_eq!(s.redact("$r").unwrap(), Some(("!a".into(), "$2".into())));
        assert_eq!(s.redact("$3").unwrap(), Some(("!a".into(), "$3".into())));
        let (_, m) = s.message("$3", &sig).unwrap().unwrap();
        assert!(m.deleted && m.t == "okay"); // the owner still sees what a deleted message said
        s.add_message("!a", "sched-1", 5000, true, "later", true).unwrap();
        assert_eq!(s.due(4000).unwrap().len(), 0);
        assert_eq!(s.due(6000).unwrap().len(), 1);
        assert!(!s.remove_scheduled("!other", "sched-1").unwrap(), "only from its own room");
        assert!(!s.remove_scheduled("!a", "$2").unwrap(), "a sent message is never removed this way");
        assert!(s.remove_scheduled("!a", "sched-1").unwrap());
        assert_eq!(s.due(6000).unwrap().len(), 0, "a cancelled message is never sent");
        s.set_flag("!a", Setting::Hidden, 1).unwrap();
        assert!(s.chats(&sig).unwrap().is_empty());
    }
}
