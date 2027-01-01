//! The owner's contacts: the people saved in the apps' address books and in the phone's own. Someone who only wrote
//! once is not one (`Chat.saved`). Each bridge is asked now and then: WhatsApp and Telegram list the people saved there;
//! Instagram and TikTok have no such list, and an app that is signed out answers with an error and changes nothing.
//! The phone's list comes from the app, once the owner allows it there. It stays on this server: a number is only
//! looked up on WhatsApp when the owner taps that person.

use crate::App;
use crate::api::{Res, bad, internal};
use crate::media::Signer;
use crate::store::{R, Store};
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, put};
use axum::{Json, Router};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS address_book(pf TEXT NOT NULL, user TEXT NOT NULL, room TEXT, name TEXT NOT NULL, photo TEXT, phone TEXT,
  PRIMARY KEY(pf, user));
CREATE TABLE IF NOT EXISTS phone_book(phone TEXT PRIMARY KEY, name TEXT NOT NULL);
";

/// The bridges need a moment to connect after a start.
const FIRST: Duration = Duration::from_secs(20);
const TICK: Duration = Duration::from_secs(60 * 60);
const MAX_PHONE_BOOK: usize = 10_000;
const MAX_NAME: usize = 120;
const PHONE_DIGITS: std::ops::RangeInclusive<usize> = 7..=15;

/// A person in an app's address book. WhatsApp knows people by two ids (number and "lid"), so the chat (`room`) can
/// be with the other id: either one counts.
#[derive(Clone)]
struct Entry { user: String, room: Option<String>, name: String, photo: Option<String>, phone: Option<String> }

fn digits(s: &str) -> String { s.chars().filter(char::is_ascii_digit).collect() }

/// The number in a WhatsApp account id ("@whatsapp_4917…:home"); none for a "lid" id.
fn number_of(user: &str) -> Option<&str> {
    let id = user.strip_prefix("@whatsapp_")?.split(':').next()?;
    (!id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())).then_some(id)
}

fn entry(v: &Value) -> Option<Entry> {
    let user = v["mxid"].as_str().filter(|u| u.starts_with('@'))?;
    let tel = v["identifiers"].as_array().into_iter().flatten().filter_map(|i| i.as_str()?.strip_prefix("tel:")).next().map(digits);
    let name = v["name"].as_str().map(crate::tags::plain_name).filter(|n| !n.is_empty()).map(str::to_string);
    Some(Entry {
        user: user.to_string(),
        room: v["dm_room_mxid"].as_str().filter(|r| !r.is_empty()).map(str::to_string),
        phone: tel.or_else(|| number_of(user).map(str::to_string)),
        name: name.or_else(|| v["id"].as_str().map(str::to_string))?,
        photo: v["avatar_url"].as_str().filter(|p| p.starts_with("mxc://")).map(str::to_string),
    })
}

/// `SavedContact` in the app. `user`: their account on `pf`; without one only the phone knows them.
#[derive(Serialize, Debug, Default, PartialEq)]
pub struct SavedContact {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub pf: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub photo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub chat: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub phone: Option<String>,
}

#[derive(Deserialize)]
struct PhoneEntry { name: String, phone: String }
#[derive(Deserialize)]
struct PhoneBook { contacts: Vec<PhoneEntry> }

impl Store {
    /// Whether the person in this one-to-one chat is a contact, and the phone's name for them when only it knows them.
    pub(crate) fn contact_in(&self, room: &str, peer: Option<&str>) -> R<(bool, Option<String>)> {
        if self.0.query_row("SELECT EXISTS(SELECT 1 FROM address_book WHERE room=?1 OR user=?2)", params![room, peer], |r| r.get(0))? { return Ok((true, None)) }
        let Some(number) = peer.and_then(number_of) else { return Ok((false, None)) };
        let name: Option<String> = self.0.query_row("SELECT name FROM phone_book WHERE phone=?1", [number], |r| r.get(0)).optional()?;
        Ok((name.is_some(), name))
    }

    /// Each contact's chat, with the name the phone gives it.
    fn known_rooms(&self) -> R<HashSet<(String, Option<String>)>> {
        let rooms: Vec<(String, Option<String>)> = self.0.prepare("SELECT id, peer FROM rooms WHERE grp=0 AND hidden=0")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        let mut out = HashSet::new();
        for (id, peer) in rooms {
            let (saved, name) = self.contact_in(&id, peer.as_deref())?;
            if saved { out.insert((id, name)); }
        }
        Ok(out)
    }

    /// Runs a change and returns the chats that became a contact's, stopped being one, or got another name.
    fn changed_by(&self, change: impl FnOnce(&rusqlite::Transaction) -> R<()>) -> R<Vec<String>> {
        let before = self.known_rooms()?;
        let tx = self.0.unchecked_transaction()?;
        change(&tx)?;
        tx.commit()?;
        let ids: HashSet<String> = self.known_rooms()?.symmetric_difference(&before).map(|(id, _)| id.clone()).collect();
        Ok(ids.into_iter().collect())
    }

    /// Replaces one app's address book.
    fn set_address_book(&self, pf: &str, list: &[Entry]) -> R<Vec<String>> {
        self.changed_by(|tx| {
            tx.execute("DELETE FROM address_book WHERE pf=?1", [pf])?;
            let mut q = tx.prepare("INSERT OR REPLACE INTO address_book(pf, user, room, name, photo, phone) VALUES(?1, ?2, ?3, ?4, ?5, ?6)")?;
            for e in list { q.execute(params![pf, e.user, e.room, e.name, e.photo, e.phone])?; }
            Ok(())
        })
    }

    /// Replaces the phone's address book: (number with country code, name). An empty list forgets it.
    fn set_phone_book(&self, list: &[(String, String)]) -> R<Vec<String>> {
        self.changed_by(|tx| {
            tx.execute("DELETE FROM phone_book", [])?;
            let mut q = tx.prepare("INSERT OR IGNORE INTO phone_book(phone, name) VALUES(?1, ?2)")?;
            for (phone, name) in list { q.execute(params![phone, name])?; }
            Ok(())
        })
    }

    /// Every contact, by name: the apps' first, then the people only the phone knows. Hidden and blocked ones are left out.
    fn saved_contacts(&self, own: &[String], signer: &Signer) -> R<Vec<SavedContact>> {
        type Row = (String, String, Option<String>, String, Option<String>, Option<String>);
        let rows: Vec<Row> = self.0.prepare("SELECT pf, user, room, name, photo, phone FROM address_book")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?.collect::<R<_>>()?;
        let mut numbers = HashSet::new();
        let mut out = Vec::new();
        for (pf, user, room, name, photo, phone) in rows {
            if let Some(p) = &phone { numbers.insert(p.clone()); }
            let hidden: bool = self.0.query_row("SELECT EXISTS(SELECT 1 FROM rooms WHERE hidden=1 AND grp=0 AND (id=?1 OR peer=?2))", params![room, user], |r| r.get(0))?;
            if hidden || own.contains(&user) { continue }
            let chat = match room { Some(r) if self.has_room(&r)? => Some(r), _ => self.dm_with(&user)? };
            out.push(SavedContact { name, pf: Some(pf), photo: photo.and_then(|p| signer.path(&p, Some((96, 96)))), chat, phone: phone.map(|p| format!("+{p}")), user: Some(user) });
        }
        let phone: Vec<(String, String)> = self.0.prepare("SELECT phone, name FROM phone_book")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        for (number, name) in phone {
            if numbers.contains(&number) { continue }
            let room: Option<(String, String, bool)> = self.0.query_row("SELECT id, peer, hidden FROM rooms WHERE grp=0 AND peer GLOB '@whatsapp_' || ?1 || ':*' LIMIT 1",
                [&number], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
            let phone = Some(format!("+{number}"));
            match room {
                Some((_, user, hidden)) if hidden || own.contains(&user) => {}
                Some((id, user, _)) => out.push(SavedContact { name, pf: Some("wa".into()), user: Some(user), chat: Some(id), phone, photo: None }),
                None => out.push(SavedContact { name, phone, ..Default::default() }),
            }
        }
        out.sort_by_key(|c| c.name.to_lowercase());
        Ok(out)
    }
}

async fn look(app: &App) {
    for b in app.bridges.all() {
        let list: Vec<Entry> = match app.bridges.contacts(b).await {
            Ok(l) => l.iter().filter_map(entry).collect(),
            Err(e) => { tracing::debug!("{} address book: {e}", b.pf); continue }
        };
        let changed = app.store().set_address_book(b.pf, &list);
        match changed {
            Ok(rooms) => crate::people::push_chats(app, &rooms),
            Err(e) => tracing::warn!("{} address book: {e}", b.pf),
        }
    }
}

pub async fn run(app: Arc<App>) {
    tokio::time::sleep(FIRST).await;
    loop {
        look(&app).await;
        tokio::time::sleep(TICK).await;
    }
}

/// `GET /v1/contacts`: everyone the owner saved, with or without a chat.
async fn contacts(State(app): State<Arc<App>>) -> Res<Json<Vec<SavedContact>>> {
    let own = app.bridges.own_known();
    app.store().saved_contacts(&own, &app.signer).map(Json).map_err(internal)
}

/// `PUT /v1/contacts/phone` `{contacts: [{name, phone}]}`: the phone's address book, whole. Numbers without a country
/// code can't be matched to anyone and are skipped.
async fn put_phone(State(app): State<Arc<App>>, Json(b): Json<PhoneBook>) -> Res<StatusCode> {
    if b.contacts.len() > MAX_PHONE_BOOK { return Err(bad("That is too many contacts")) }
    let list = phone_list(b.contacts);
    let rooms = app.store().set_phone_book(&list).map_err(internal)?;
    crate::people::push_chats(&app, &rooms);
    Ok(StatusCode::NO_CONTENT)
}

fn phone_list(l: Vec<PhoneEntry>) -> Vec<(String, String)> {
    l.into_iter().filter_map(|e| {
        let p = e.phone.trim();
        let number = if p.starts_with('+') { digits(p) } else { digits(p).strip_prefix("00")?.to_string() };
        let name: String = e.name.trim().chars().take(MAX_NAME).collect();
        (!name.is_empty() && PHONE_DIGITS.contains(&number.len())).then_some((number, name))
    }).collect()
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/contacts", get(contacts)).route("/v1/contacts/phone", put(put_phone))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{RoomInfo, Setting};
    use serde_json::json;

    fn store() -> (Store, Signer) {
        let s = Store::open(":memory:").unwrap();
        for (room, group, peer) in [("!dana", false, Some("@whatsapp_1555001:h")), ("!lid", false, Some("@whatsapp_lid-2:h")),
            ("!code", false, Some("@whatsapp_1555003:h")), ("!team", true, None)] {
            s.upsert_room(room, &RoomInfo { name: room, pf: "wa", photo: None, group, peer }).unwrap();
        }
        (s, Signer::new(&["k".repeat(24)]))
    }
    fn book() -> Vec<Entry> {
        [json!({ "mxid": "@whatsapp_1555001:h", "name": "Dana (WA)" }),
         json!({ "mxid": "@whatsapp_1555002:h", "name": "Lior", "dm_room_mxid": "!lid", "identifiers": ["tel:+1555002"] }),
         json!({ "mxid": "@whatsapp_1555004:h", "name": "Never wrote" }), json!({ "name": "no account" })].iter().filter_map(entry).collect()
    }

    #[test]
    fn marks_chats_with_saved_people() {
        let (s, sig) = store();
        let saved = |room: &str| s.chat(room, &sig).unwrap().unwrap().saved;
        let mut changed = s.set_address_book("wa", &book()).unwrap();
        changed.sort();
        assert_eq!(changed, ["!dana", "!lid"]);
        assert!(saved("!dana") && saved("!lid") && !saved("!code") && !saved("!team"));
        assert!(s.set_address_book("wa", &book()).unwrap().is_empty(), "nothing new, nothing to tell the apps");
        assert!(s.set_address_book("tg", &[]).unwrap().is_empty(), "another app's list leaves this one alone");
        assert_eq!(s.set_address_book("wa", &book()[1..]).unwrap(), ["!dana"]);
        assert!(!saved("!dana"));
    }

    #[test]
    fn the_phone_names_people_and_adds_the_missing_ones() {
        let (s, sig) = store();
        s.set_address_book("wa", &book()).unwrap();
        let e = |name: &str, phone: &str| PhoneEntry { name: name.into(), phone: phone.into() };
        let list = phone_list(vec![e("Dana K", "+1 555 001"), e("Coach", "001555003"), e("Grandma", "+1 555 009"), e("Local", "050 123 4567"), e(" ", "+1555010")]);
        assert_eq!(list.len(), 3, "a number without a country code or a name is skipped");
        assert_eq!(s.set_phone_book(&list).unwrap(), ["!code"]);
        let chat = s.chat("!code", &sig).unwrap().unwrap();
        assert!(chat.saved && chat.name == "Coach");
        let all = s.saved_contacts(&[], &sig).unwrap();
        let names: Vec<_> = all.iter().map(|c| (c.name.as_str(), c.chat.as_deref())).collect();
        assert_eq!(names, [("Coach", Some("!code")), ("Dana", Some("!dana")), ("Grandma", None), ("Lior", Some("!lid")), ("Never wrote", None)]);
        assert!(all[2].user.is_none() && all[2].phone.as_deref() == Some("+1555009"));
        s.set_flag("!dana", Setting::Hidden, 1).unwrap();
        assert!(!s.saved_contacts(&["@whatsapp_1555004:h".into()], &sig).unwrap().iter().any(|c| c.name == "Dana" || c.name == "Never wrote"));
        assert_eq!(s.set_phone_book(&[]).unwrap(), ["!code"]);
        assert!(!s.chat("!code", &sig).unwrap().unwrap().saved);
    }
}
