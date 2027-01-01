//! Contacts: a person is a group of linked accounts (their WhatsApp, Instagram, TikTok…). Settings live on the
//! person (the default) and on each account (an override, or none to follow the person). Muting reaches the
//! one-to-one chats of those accounts. Stored with the owner's settings, so a cache rebuild keeps them.

use crate::api::{Res, bad, internal};
use crate::matrix::platform_of;
use crate::media::Signer;
use crate::store::{R, Store};
use crate::App;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY, name TEXT NOT NULL, muted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS accounts(user TEXT PRIMARY KEY, person INTEGER NOT NULL, muted INTEGER);
CREATE TABLE IF NOT EXISTS known(user TEXT PRIMARY KEY, name TEXT NOT NULL, photo TEXT);
";

#[derive(Serialize, Debug)]
pub struct Person {
    pub id: i64, pub name: String, pub photo: Option<String>,
    /// The same photo at full size (for opening it big).
    #[serde(rename = "photoFull")]
    pub photo_full: Option<String>,
    pub muted: bool, pub accounts: Vec<Account>,
    /// Photos the owner added (photos.rs); the main one is also `photo`.
    pub photos: Vec<crate::photos::Photo>,
}

#[derive(Serialize, Debug)]
pub struct Account {
    pub user: String, pub pf: &'static str, pub name: String, pub photo: Option<String>,
    /// The photo at full size.
    #[serde(rename = "photoFull")]
    pub photo_full: Option<String>,
    /// The account's own mute, or None to follow the person.
    pub muted: Option<bool>,
    /// What applies now (the account's own setting, else the person's).
    pub on: bool,
    /// Your one-to-one chat with this account, if there is one.
    pub chat: Option<String>,
}

/// Someone you can link to a person: an account you have a one-to-one chat with, or one from an app's address book.
#[derive(Serialize, Debug)]
pub struct Candidate {
    pub user: String, pub pf: &'static str, pub name: String, pub photo: Option<String>,
    /// Your one-to-one chat with them; none for someone from the app's address book you never wrote to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat: Option<String>,
    /// Their user name or phone number on the app, when it says one: tells people with the same name apart.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handle: Option<String>,
}

impl Store {
    /// What Matrix last said about an account: its name and photo (from any room it is in).
    fn seen(&self, user: &str) -> R<(String, Option<String>)> {
        let hit: Option<(String, Option<String>)> = self.0.query_row(
            "SELECT m.name, m.photo FROM members m JOIN rooms r ON r.id=m.room WHERE m.user=?1 ORDER BY r.last_ts DESC LIMIT 1",
            [user], |r| Ok((r.get(0)?, r.get(1)?)),
        ).optional()?;
        if let Some(hit) = hit { return Ok(hit) }
        // Never in a room with us: what the app's address book said (contacts.rs).
        let known: Option<(String, Option<String>)> = self.0.query_row("SELECT name, photo FROM known WHERE user=?1", [user], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        Ok(known.unwrap_or_else(|| (user.trim_start_matches('@').split(':').next().unwrap_or(user).to_string(), None)))
    }

    /// The person an account belongs to; a new person (named like the account) the first time.
    pub(crate) fn person_of(&self, user: &str) -> R<i64> {
        if let Some(id) = self.0.query_row("SELECT person FROM accounts WHERE user=?1", [user], |r| r.get(0)).optional()? { return Ok(id) }
        let (name, _) = self.seen(user)?;
        self.0.execute("INSERT INTO people(name) VALUES(?1)", [&name])?;
        let id = self.0.last_insert_rowid();
        self.0.execute("INSERT INTO accounts(user, person) VALUES(?1, ?2)", params![user, id])?;
        Ok(id)
    }

    pub fn person(&self, user: &str, signer: &Signer) -> R<Person> {
        let id = self.person_of(user)?;
        let (name, muted): (String, bool) = self.0.query_row("SELECT name, muted FROM people WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let users: Vec<(String, Option<bool>)> = self.0.prepare("SELECT user, muted FROM accounts WHERE person=?1 ORDER BY rowid")?
            .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        let mut accounts = Vec::new();
        for (u, own) in users {
            let (n, p) = self.seen(&u)?;
            let photo = p.as_deref().and_then(|p| signer.path(p, Some((96, 96))));
            let photo_full = p.as_deref().and_then(|p| signer.path(p, None));
            accounts.push(Account { pf: platform_of(std::slice::from_ref(&u)), name: n, photo, photo_full, muted: own, on: own.unwrap_or(muted), chat: self.dm_with(&u)?, user: u });
        }
        let photos = self.photos_of(id, signer)?;
        let (photo, photo_full) = match (photos.iter().find(|p| p.main), accounts.iter().find(|a| a.photo.is_some())) {
            (Some(p), _) => (p.photo.clone(), p.photo_full.clone()),
            (None, Some(a)) => (a.photo.clone(), a.photo_full.clone()),
            (None, None) => (None, None),
        };
        Ok(Person { id, name, photo, photo_full, muted, accounts, photos })
    }

    /// Puts `other`'s accounts into `user`'s person (the other person goes away).
    pub fn link(&self, user: &str, other: &str) -> R<()> {
        let (to, from) = (self.person_of(user)?, self.person_of(other)?);
        if to == from { return Ok(()) }
        self.0.execute("UPDATE accounts SET person=?1 WHERE person=?2", params![to, from])?;
        self.move_photos(from, to)?;
        self.0.execute("DELETE FROM people WHERE id=?1", [from]).map(|_| ())
    }

    /// Takes one account out of its person, into a person of its own.
    pub fn unlink(&self, user: &str) -> R<()> {
        self.person_of(user)?;
        let (name, _) = self.seen(user)?;
        self.0.execute("INSERT INTO people(name) VALUES(?1)", [&name])?;
        self.0.execute("UPDATE accounts SET person=?2, muted=NULL WHERE user=?1", params![user, self.0.last_insert_rowid()]).map(|_| ())
    }

    pub fn rename_person(&self, user: &str, name: &str) -> R<()> {
        let id = self.person_of(user)?;
        self.0.execute("UPDATE people SET name=?2 WHERE id=?1", params![id, name]).map(|_| ())
    }

    /// The person's default mute; returns the chats whose mute changed.
    pub fn mute_person(&self, user: &str, muted: bool) -> R<Vec<String>> {
        let id = self.person_of(user)?;
        self.0.execute("UPDATE people SET muted=?2 WHERE id=?1", params![id, muted])?;
        self.apply_mutes(id)
    }

    /// One account's mute: Some to override the person, None to follow it.
    pub fn mute_account(&self, user: &str, muted: Option<bool>) -> R<Vec<String>> {
        let id = self.person_of(user)?;
        self.0.execute("UPDATE accounts SET muted=?2 WHERE user=?1", params![user, muted])?;
        self.apply_mutes(id)
    }

    fn apply_mutes(&self, person: i64) -> R<Vec<String>> {
        let rows: Vec<(String, bool)> = self.0.prepare(
            "SELECT a.user, coalesce(a.muted, p.muted) FROM accounts a JOIN people p ON p.id=a.person WHERE a.person=?1",
        )?.query_map([person], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        let mut changed = Vec::new();
        for (u, on) in rows {
            let Some(room) = self.dm_with(&u)? else { continue };
            if self.0.execute("UPDATE rooms SET muted=?2 WHERE id=?1 AND muted<>?2", params![room, on])? > 0 { changed.push(room) }
        }
        Ok(changed)
    }

    /// Accounts with a one-to-one chat that are not in this person yet, newest chat first.
    pub fn candidates(&self, user: &str, own: &[String], signer: &Signer) -> R<Vec<Candidate>> {
        let id = self.person_of(user)?;
        let rows: Vec<(String, String, Option<String>, String)> = self.0.prepare(
            "SELECT m.user, m.name, m.photo, r.id FROM rooms r JOIN members m ON m.room=r.id
             WHERE r.grp=0 AND r.hidden=0 AND m.user NOT IN (SELECT user FROM accounts WHERE person=?1)
             ORDER BY r.last_ts DESC",
        )?.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<R<_>>()?;
        let mut seen = std::collections::HashSet::new();
        Ok(rows.into_iter()
            .filter(|(u, ..)| !own.contains(u) && !u.split(':').next().unwrap_or_default().ends_with("bot") && seen.insert(u.clone()))
            .map(|(u, n, p, chat)| Candidate { pf: platform_of(std::slice::from_ref(&u)), name: n, photo: p.and_then(|p| signer.path(&p, Some((96, 96)))), chat: Some(chat), user: u, handle: None })
            .collect())
    }
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/people/{user}", get(get_person).patch(patch_person))
        .route("/v1/people/{user}/candidates", get(candidates))
        .route("/v1/people/{user}/link", post(link))
        .route("/v1/people/find", post(crate::contacts::find))
        .route("/v1/people/{user}/unlink", post(unlink))
        .route("/v1/people/{user}/accounts/{acct}", patch(patch_account))
}

/// A Matrix user id as the app sends it.
pub(crate) fn check_user(u: &str) -> Res<()> {
    if u.starts_with('@') && u.contains(':') && u.len() < 256 { Ok(()) } else { Err(bad("Unknown person")) }
}

async fn get_person(State(app): State<Arc<App>>, Path(user): Path<String>) -> Res<Json<Person>> {
    check_user(&user)?;
    app.store().person(&user, &app.signer).map(Json).map_err(internal)
}

#[derive(Deserialize)]
struct PersonPatch { muted: Option<bool>, name: Option<String> }

async fn patch_person(State(app): State<Arc<App>>, Path(user): Path<String>, Json(b): Json<PersonPatch>) -> Res<Json<Person>> {
    check_user(&user)?;
    if let Some(n) = &b.name {
        let n = n.trim();
        if n.is_empty() || n.chars().count() > 80 { return Err(bad("Give them a name up to 80 characters")) }
        app.store().rename_person(&user, n).map_err(internal)?;
    }
    if let Some(m) = b.muted { let rooms = app.store().mute_person(&user, m).map_err(internal)?; push_chats(&app, &rooms) }
    app.store().person(&user, &app.signer).map(Json).map_err(internal)
}

#[derive(Deserialize)]
struct AccountPatch { muted: Option<bool> }

/// `{"muted": true|false}` overrides the person; `{"muted": null}` follows the person again.
async fn patch_account(State(app): State<Arc<App>>, Path((user, acct)): Path<(String, String)>, Json(b): Json<AccountPatch>) -> Res<Json<Person>> {
    check_user(&user)?;
    check_user(&acct)?;
    let rooms = app.store().mute_account(&acct, b.muted).map_err(internal)?;
    push_chats(&app, &rooms);
    app.store().person(&user, &app.signer).map(Json).map_err(internal)
}

async fn candidates(State(app): State<Arc<App>>, Path(user): Path<String>) -> Res<Json<Vec<Candidate>>> {
    check_user(&user)?;
    let own = app.bridges.own_known();
    let mut out = app.store().candidates(&user, &own, &app.signer).map_err(internal)?;
    let linked: Vec<String> = app.store().person(&user, &app.signer).map_err(internal)?.accounts.into_iter().map(|a| a.user).collect();
    let mut seen: std::collections::HashSet<String> = out.iter().map(|c| c.user.clone()).chain(linked).chain(own).collect();
    for c in crate::contacts::address_books(&app).await { if seen.insert(c.user.clone()) { out.push(c) } }
    Ok(Json(out))
}

#[derive(Deserialize)]
struct LinkBody { other: String }

async fn link(State(app): State<Arc<App>>, Path(user): Path<String>, Json(b): Json<LinkBody>) -> Res<Json<Person>> {
    check_user(&user)?;
    check_user(&b.other)?;
    app.store().link(&user, &b.other).map_err(internal)?;
    let rooms = app.store().person(&user, &app.signer).map_err(internal)?.accounts.into_iter().filter_map(|a| a.chat).collect::<Vec<_>>();
    push_chats(&app, &rooms); // their chats become one (merge.rs); the apps drop the separate rows
    app.store().person(&user, &app.signer).map(Json).map_err(internal)
}

async fn unlink(State(app): State<Arc<App>>, Path(user): Path<String>) -> Res<StatusCode> {
    check_user(&user)?;
    let before = app.store().person(&user, &app.signer).map_err(internal)?.accounts.into_iter().filter_map(|a| a.chat).collect::<Vec<_>>();
    app.store().unlink(&user).map_err(internal)?;
    push_chats(&app, &before); // the merged chat and the account's own chat, apart again
    Ok(StatusCode::NO_CONTENT)
}

/// Chats whose mute, contact or picture changed reach every app.
pub(crate) fn push_chats(app: &App, rooms: &[String]) {
    for r in rooms {
        let chat = app.store().chat(r, &app.signer).ok().flatten();
        if let Some(chat) = chat { app.emit(crate::model::Event::Chat { chat }) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn links_accounts_and_mutes_per_app() {
        let s = Store::open(":memory:").unwrap();
        let sig = Signer::new(&["k".repeat(24)]);
        for (room, user, name) in [("!wa", "@whatsapp_1:h", "Oger"), ("!ig", "@meta_2:h", "oger.ig")] {
            s.upsert_room(room, &crate::store::RoomInfo { name, pf: "x", photo: None, group: false, peer: Some(user) }).unwrap();
            s.set_members(room, &[(user.into(), name.into(), None)]).unwrap();
        }
        s.link("@whatsapp_1:h", "@meta_2:h").unwrap();
        let p = s.person("@meta_2:h", &sig).unwrap();
        assert_eq!((p.name.as_str(), p.accounts.len(), p.accounts[1].pf), ("Oger", 2, "ig"));
        assert_eq!(s.mute_person("@whatsapp_1:h", true).unwrap().len(), 2); // both chats muted
        assert_eq!(s.mute_account("@whatsapp_1:h", Some(false)).unwrap(), vec!["!wa".to_string()]); // WhatsApp stays on
        let p = s.person("@whatsapp_1:h", &sig).unwrap();
        assert_eq!((p.accounts[0].on, p.accounts[1].on, p.accounts[0].muted), (false, true, Some(false)));
        assert!(s.candidates("@whatsapp_1:h", &[], &sig).unwrap().is_empty());
        s.unlink("@meta_2:h").unwrap();
        assert_eq!(s.person("@whatsapp_1:h", &sig).unwrap().accounts.len(), 1);
    }
}
