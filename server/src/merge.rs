//! One person, one chat. When a contact card links someone's accounts on several apps, their one-to-one
//! chats show as one chat under the oldest room's id. Each message says which app it came through; sending,
//! reading and blocking pick the room by app. Rooms the owner hid (or blocked) drop out of the chat.

use crate::media::Signer;
use crate::model::{Chat, Event};
use crate::store::{R, Store};
use rusqlite::{OptionalExtension, params};

/// The one-to-one rooms of the person who owns `?1`'s peer account, oldest room first.
const FAMILY: &str = "SELECT r.id, r.pf FROM rooms r JOIN accounts a ON a.user = r.peer
    WHERE r.grp = 0 AND (?2 OR r.hidden = 0) AND a.person =
      (SELECT a2.person FROM rooms r2 JOIN accounts a2 ON a2.user = r2.peer WHERE r2.id = ?1 AND r2.grp = 0)
    ORDER BY r.rowid";

impl Store {
    /// The rooms of the chat `room` belongs to, oldest first, each with its app. Just the room itself when
    /// it is a group, or nobody is linked to the other person; empty when the room is unknown.
    pub fn family(&self, room: &str, with_hidden: bool) -> R<Vec<(String, String)>> {
        let rooms: Vec<(String, String)> = self.0.prepare_cached(FAMILY)?
            .query_map(params![room, with_hidden], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        if rooms.iter().any(|(r, _)| r == room) { return Ok(rooms) }
        let own: Option<String> = self.0.query_row("SELECT pf FROM rooms WHERE id=?1", [room], |r| r.get(0)).optional()?;
        Ok(own.map(|pf| vec![(room.to_string(), pf)]).unwrap_or_default())
    }

    pub fn is_group(&self, room: &str) -> R<bool> {
        Ok(self.0.query_row("SELECT grp FROM rooms WHERE id=?1", [room], |r| r.get(0)).optional()?.unwrap_or(false))
    }

    /// The id the apps know this room by (the merged chat's oldest room), with the room's own app when it
    /// is part of a merged chat.
    pub fn chat_id_of(&self, room: &str) -> R<(String, Option<String>)> {
        let fam = self.family(room, false)?;
        if fam.len() < 2 { return Ok((room.to_string(), None)) }
        let pf = fam.iter().find(|(r, _)| r == room).map(|(_, p)| p.clone());
        Ok((fam[0].0.clone(), pf))
    }

    /// The room to send through for `pf` in this chat (the chat's own room when it has none on that app).
    pub fn room_on(&self, chat: &str, pf: Option<&str>) -> R<String> {
        let fam = self.family(chat, false)?;
        Ok(pf.and_then(|pf| fam.iter().find(|(_, p)| p == pf)).map(|(r, _)| r.clone()).unwrap_or_else(|| chat.to_string()))
    }

    /// A chat as the apps see it: a linked person's rooms merged into one, named after the person.
    pub fn chat(&self, room: &str, signer: &Signer) -> R<Option<Chat>> {
        let fam = self.family(room, false)?;
        if fam.len() < 2 { return self.room_chat(room, signer) }
        let mut parts = Vec::new();
        for (r, _) in &fam { if let Some(c) = self.room_chat(r, signer)? { parts.push(c) } }
        let name: Option<String> = self.0.query_row(
            "SELECT p.name FROM rooms r JOIN accounts a ON a.user = r.peer JOIN people p ON p.id = a.person WHERE r.id = ?1",
            [&fam[0].0], |r| r.get(0),
        ).optional()?;
        Ok(merge(parts).map(|c| Chat { name: name.unwrap_or_else(|| c.name.clone()), ..c }))
    }

    /// Every chat the apps list, newest first; a merged chat once.
    pub fn chats(&self, signer: &Signer) -> R<Vec<Chat>> {
        let ids = self.0.prepare("SELECT id FROM rooms WHERE hidden=0 ORDER BY last_ts DESC")?
            .query_map([], |r| r.get::<_, String>(0))?.collect::<R<Vec<_>>>()?;
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for id in ids {
            if let Some(c) = self.chat(&id, signer)? { if seen.insert(c.id.clone()) { out.push(c) } }
        }
        Ok(out)
    }
}

/// One chat out of a person's rooms (oldest first): messages in time order, each with its app; unread
/// counts added; the chat's app is the one they last wrote on, so a reply goes back there.
pub fn merge(parts: Vec<Chat>) -> Option<Chat> {
    let mut it = parts.into_iter();
    let mut out = it.next()?;
    let rest: Vec<Chat> = it.collect();
    if rest.is_empty() { return Some(out) }
    let newest = |c: &Chat| c.msgs.iter().filter(|m| !m.sched).filter_map(|m| m.ts).max().unwrap_or(0);
    let (mut pfs, mut rooms) = (vec![out.pf.clone()], vec![out.id.clone()]);
    let (mut best, mut best_pf) = (newest(&out), out.pf.clone());
    let own = out.pf.clone();
    for m in &mut out.msgs { m.pf = Some(own.clone()) }
    for mut c in rest {
        if !pfs.contains(&c.pf) { pfs.push(c.pf.clone()) }
        rooms.push(c.id.clone());
        let n = newest(&c);
        if n > best { (best, best_pf, out.time) = (n, c.pf.clone(), c.time.clone()) }
        out.unread += c.unread;
        out.prio = out.prio.max(c.prio);
        out.photo = out.photo.take().or(c.photo.take());
        out.ai_off |= c.ai_off;
        out.dnd_pass |= c.dnd_pass;
        out.no_receipts |= c.no_receipts;
        if out.flag.is_none() && c.flag.is_some() { (out.flag, out.em_reason) = (c.flag.take(), c.em_reason.take()) }
        for m in &mut c.msgs { m.pf = Some(c.pf.clone()) }
        out.msgs.append(&mut c.msgs);
    }
    out.msgs.sort_by_key(|m| (m.sched, m.ts.unwrap_or(0)));
    out.pf = best_pf;
    out.pfs = pfs;
    out.rooms = rooms;
    Some(out)
}

/// Events name rooms; the apps know a merged chat by its oldest room. Chat events are already merged.
pub fn remap(store: &Store, e: Event) -> Event {
    let id = |room: &str| store.chat_id_of(room).unwrap_or_else(|_| (room.to_string(), None));
    match e {
        Event::Message { chat_id, mut message } => {
            let (chat_id, pf) = id(&chat_id);
            if pf.is_some() { message.pf = pf }
            Event::Message { chat_id, message }
        }
        Event::Typing { chat_id, typing } => Event::Typing { chat_id: id(&chat_id).0, typing },
        Event::Read { chat_id, message_id } => Event::Read { chat_id: id(&chat_id).0, message_id },
        Event::Notify { chat_id, id: nid, title, body } => Event::Notify { chat_id: id(&chat_id).0, id: nid, title, body },
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Message;
    use crate::store::RoomInfo;

    fn msg(id: &str, ts: i64) -> Message { Message { id: id.into(), ts: Some(ts), t: id.into(), ..Default::default() } }
    fn chat(id: &str, pf: &str, unread: i64, msgs: Vec<Message>) -> Chat {
        Chat { id: id.into(), name: id.into(), pf: pf.into(), photo: None, group: false, prio: 0, time: format!("t{id}"), unread,
            peer: None, muted: false, archived: false, msgs, pfs: vec![], rooms: vec![],
            ai_off: false, dnd_pass: false, no_receipts: false, flag: None, em_reason: None }
    }

    #[test]
    fn merges_rooms_in_time_order_and_replies_where_they_last_wrote() {
        let c = merge(vec![chat("!wa", "wa", 1, vec![msg("a", 1), msg("c", 3)]), chat("!ig", "ig", 2, vec![msg("b", 2), msg("d", 4)])]).unwrap();
        assert_eq!(c.id, "!wa");
        assert_eq!(c.msgs.iter().map(|m| (m.id.as_str(), m.pf.as_deref().unwrap())).collect::<Vec<_>>(),
            vec![("a", "wa"), ("b", "ig"), ("c", "wa"), ("d", "ig")]);
        assert_eq!((c.unread, c.pf.as_str(), c.time.as_str()), (3, "ig", "t!ig"));
        assert_eq!((c.pfs.clone(), c.rooms.clone()), (vec!["wa".to_string(), "ig".into()], vec!["!wa".to_string(), "!ig".into()]));
        let one = merge(vec![chat("!x", "wa", 0, vec![msg("a", 1)])]).unwrap();
        assert!(one.pfs.is_empty() && one.msgs[0].pf.is_none());
    }

    #[test]
    fn family_follows_linked_people_and_skips_hidden_rooms() {
        let s = Store::open(":memory:").unwrap();
        let sig = Signer::new(&["k".repeat(24)]);
        for (room, pf, user) in [("!wa", "wa", "@whatsapp_1:h"), ("!ig", "ig", "@meta_2:h"), ("!other", "wa", "@whatsapp_3:h")] {
            s.upsert_room(room, &RoomInfo { name: room, pf, photo: None, group: false, peer: Some(user) }).unwrap();
            s.set_members(room, &[(user.into(), room.into(), None)]).unwrap();
        }
        assert_eq!(s.family("!ig", false).unwrap(), vec![("!ig".to_string(), "ig".to_string())]); // not linked yet
        s.link("@whatsapp_1:h", "@meta_2:h").unwrap();
        assert_eq!(s.family("!ig", false).unwrap().len(), 2);
        assert_eq!(s.chat_id_of("!ig").unwrap(), ("!wa".to_string(), Some("ig".to_string())));
        assert_eq!(s.room_on("!wa", Some("ig")).unwrap(), "!ig");
        assert_eq!(s.room_on("!wa", Some("tg")).unwrap(), "!wa");
        let all = s.chats(&sig).unwrap();
        assert_eq!(all.len(), 2); // the linked pair once, plus the other person
        assert_eq!(s.chat("!ig", &sig).unwrap().unwrap().id, "!wa");
        s.set_flag("!ig", crate::store::Setting::Hidden, 1).unwrap();
        assert_eq!(s.family("!wa", false).unwrap().len(), 1);
        assert_eq!(s.family("!wa", true).unwrap().len(), 2);
        assert!(s.family("!nope", false).unwrap().is_empty());
    }
}
