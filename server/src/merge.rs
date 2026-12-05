//! One room, one chat. Chats from different apps never combine, even when a contact card links someone's
//! accounts (the card shows their other accounts; matches.rs asks whether two accounts are the same person).
//! These helpers keep the names the rest of the server calls, each now about a single room.

use crate::media::Signer;
use crate::model::{Chat, Event};
use crate::store::{R, Store};
use rusqlite::OptionalExtension;

impl Store {
    /// The chat's rooms with their app: just the room itself; empty when the room is unknown.
    pub fn family(&self, room: &str, _with_hidden: bool) -> R<Vec<(String, String)>> {
        let own: Option<String> = self.0.query_row("SELECT pf FROM rooms WHERE id=?1", [room], |r| r.get(0)).optional()?;
        Ok(own.map(|pf| vec![(room.to_string(), pf)]).unwrap_or_default())
    }

    pub fn is_group(&self, room: &str) -> R<bool> {
        Ok(self.0.query_row("SELECT grp FROM rooms WHERE id=?1", [room], |r| r.get(0)).optional()?.unwrap_or(false))
    }

    /// The id the apps know this room by: the room's own.
    pub fn chat_id_of(&self, room: &str) -> R<(String, Option<String>)> { Ok((room.to_string(), None)) }

    /// The room to send through: the chat's own room, whatever app is asked for.
    pub fn room_on(&self, chat: &str, _pf: Option<&str>) -> R<String> { Ok(chat.to_string()) }

    pub fn chat(&self, room: &str, signer: &Signer) -> R<Option<Chat>> { self.room_chat(room, signer) }

    /// Every chat the apps list, newest first.
    pub fn chats(&self, signer: &Signer) -> R<Vec<Chat>> {
        let ids = self.0.prepare("SELECT id FROM rooms WHERE hidden=0 ORDER BY last_ts DESC")?
            .query_map([], |r| r.get::<_, String>(0))?.collect::<R<Vec<_>>>()?;
        let mut out = Vec::new();
        for id in ids { if let Some(c) = self.room_chat(&id, signer)? { out.push(c) } }
        Ok(out)
    }
}

/// Events already name the chat (its room), so nothing to change.
pub fn remap(_store: &Store, e: Event) -> Event { e }

#[cfg(test)]
mod tests {
    use crate::media::Signer;
    use crate::store::{RoomInfo, Store};

    #[test]
    fn linked_accounts_keep_their_own_chats() {
        let s = Store::open(":memory:").unwrap();
        let sig = Signer::new(&["k".repeat(24)]);
        for (room, pf, user) in [("!wa", "wa", "@whatsapp_1:h"), ("!ig", "ig", "@meta_2:h")] {
            s.upsert_room(room, &RoomInfo { name: room, pf, photo: None, group: false, peer: Some(user) }).unwrap();
            s.set_members(room, &[(user.into(), room.into(), None)]).unwrap();
        }
        s.link("@whatsapp_1:h", "@meta_2:h").unwrap();
        assert_eq!(s.family("!ig", false).unwrap(), vec![("!ig".to_string(), "ig".to_string())]);
        assert_eq!(s.chat_id_of("!ig").unwrap(), ("!ig".to_string(), None));
        assert_eq!(s.room_on("!wa", Some("ig")).unwrap(), "!wa");
        let ids: Vec<String> = s.chats(&sig).unwrap().into_iter().map(|c| c.id).collect();
        assert_eq!(ids.len(), 2);
        assert_eq!(s.chat("!ig", &sig).unwrap().unwrap().id, "!ig");
        assert!(s.family("!nope", false).unwrap().is_empty());
    }
}
