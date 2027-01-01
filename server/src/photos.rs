//! Photos the owner keeps for a person: several, one of them the main picture. The main one stands in for the
//! photo from the app wherever Quipu shows that person, in the chats of all their linked accounts. Only Quipu has
//! them: nothing reaches WhatsApp or the person. The scam check and "Same person?" keep using the app's own photo.

use crate::App;
use crate::api::{Res, bad, internal, upstream};
use crate::media::Signer;
use crate::people::{Person, check_user, push_chats};
use crate::store::{R, Store};
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{delete, post, put};
use axum::{Json, Router};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS person_photos(id INTEGER PRIMARY KEY, person INTEGER NOT NULL, mxc TEXT NOT NULL, main INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS person_photos_person ON person_photos(person);
";

const MAX_PHOTOS: usize = 12;
/// Size of the small version (a square thumbnail).
const THUMB_PX: u32 = 256;

#[derive(Serialize, Debug)]
pub struct Photo {
    pub id: i64,
    pub photo: Option<String>,
    #[serde(rename = "photoFull")]
    pub photo_full: Option<String>,
    pub main: bool,
}

impl Store {
    /// The owner's photos of a person, oldest first.
    pub fn photos_of(&self, person: i64, signer: &Signer) -> R<Vec<Photo>> {
        self.0.prepare("SELECT id, mxc, main FROM person_photos WHERE person=?1 ORDER BY id")?.query_map([person], |r| {
            let mxc: String = r.get(1)?;
            Ok(Photo { id: r.get(0)?, photo: signer.path(&mxc, Some((THUMB_PX, THUMB_PX))), photo_full: signer.path(&mxc, None), main: r.get(2)? })
        })?.collect()
    }

    /// The main photo (mxc) the owner chose for the person behind an account, if any.
    pub fn main_photo(&self, user: &str) -> R<Option<String>> {
        self.0.query_row("SELECT p.mxc FROM accounts a JOIN person_photos p ON p.person=a.person AND p.main=1 WHERE a.user=?1", [user], |r| r.get(0)).optional()
    }

    fn photo_count(&self, user: &str) -> R<usize> {
        let id = self.person_of(user)?;
        self.0.query_row("SELECT count(*) FROM person_photos WHERE person=?1", [id], |r| r.get::<_, i64>(0)).map(|n| n as usize)
    }

    /// Keeps one more photo; the first one becomes the main picture. False when the person has the most allowed.
    fn add_photo(&self, user: &str, mxc: &str) -> R<bool> {
        let (id, n) = (self.person_of(user)?, self.photo_count(user)?);
        if n >= MAX_PHOTOS { return Ok(false) }
        self.0.execute("INSERT INTO person_photos(person, mxc, main) VALUES(?1, ?2, ?3)", params![id, mxc, n == 0]).map(|_| true)
    }

    /// Makes one photo the main picture; None goes back to the photo from the app. False when it isn't theirs.
    fn set_main_photo(&self, user: &str, photo: Option<i64>) -> R<bool> {
        let id = self.person_of(user)?;
        if let Some(p) = photo {
            let theirs: bool = self.0.query_row("SELECT EXISTS(SELECT 1 FROM person_photos WHERE id=?1 AND person=?2)", params![p, id], |r| r.get(0))?;
            if !theirs { return Ok(false) }
        }
        self.0.execute("UPDATE person_photos SET main=(id IS ?2) WHERE person=?1", params![id, photo]).map(|_| true)
    }

    fn remove_photo(&self, user: &str, photo: i64) -> R<bool> {
        let id = self.person_of(user)?;
        Ok(self.0.execute("DELETE FROM person_photos WHERE id=?1 AND person=?2", params![photo, id])? > 0)
    }

    /// Two people became one: their photos too. The person who stays keeps their main picture, if they have one.
    pub fn move_photos(&self, from: i64, to: i64) -> R<()> {
        self.0.execute("UPDATE person_photos SET main=0 WHERE person=?1 AND EXISTS(SELECT 1 FROM person_photos WHERE person=?2 AND main=1)", params![from, to])?;
        self.0.execute("UPDATE person_photos SET person=?2 WHERE person=?1", params![from, to]).map(|_| ())
    }
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/people/{user}/photos", post(add))
        .route("/v1/people/{user}/photos/main", put(set_main))
        .route("/v1/people/{user}/photos/{id}", delete(remove))
        .layer(DefaultBodyLimit::max(crate::profile::MAX_PHOTO + 1024))
}

fn gone() -> (StatusCode, String) { (StatusCode::NOT_FOUND, "That photo is gone".into()) }

/// The person as they are now; the chats that show their picture reach every open app.
fn changed(app: &App, user: &str) -> Res<Json<Person>> {
    let p = app.store().person(user, &app.signer).map_err(internal)?;
    let rooms: Vec<String> = p.accounts.iter().filter_map(|a| a.chat.clone()).collect();
    push_chats(app, &rooms);
    Ok(Json(p))
}

/// `POST /v1/people/{user}/photos` with the image bytes as the body.
async fn add(State(app): State<Arc<App>>, Path(user): Path<String>, headers: HeaderMap, body: Bytes) -> Res<Json<Person>> {
    check_user(&user)?;
    let kind = crate::profile::check_photo(&headers, &body)?;
    let full = || bad(&format!("A person can have up to {MAX_PHOTOS} photos"));
    if app.store().photo_count(&user).map_err(internal)? >= MAX_PHOTOS { return Err(full()) }
    let mxc = app.mx.upload(body.to_vec(), kind, "photo").await.map_err(upstream)?;
    if !app.store().add_photo(&user, &mxc).map_err(internal)? { return Err(full()) }
    changed(&app, &user)
}

#[derive(Deserialize)]
struct MainBody { id: Option<i64> }

/// `PUT /v1/people/{user}/photos/main` `{ id }`; null shows the photo from the app again.
async fn set_main(State(app): State<Arc<App>>, Path(user): Path<String>, Json(b): Json<MainBody>) -> Res<Json<Person>> {
    check_user(&user)?;
    if !app.store().set_main_photo(&user, b.id).map_err(internal)? { return Err(gone()) }
    changed(&app, &user)
}

/// `DELETE /v1/people/{user}/photos/{id}`
async fn remove(State(app): State<Arc<App>>, Path((user, id)): Path<(String, i64)>) -> Res<Json<Person>> {
    check_user(&user)?;
    if !app.store().remove_photo(&user, id).map_err(internal)? { return Err(gone()) }
    changed(&app, &user)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::RoomInfo;

    const WA: &str = "@whatsapp_1:h";
    const IG: &str = "@meta_2:h";

    fn store() -> (Store, Signer) {
        let s = Store::open(":memory:").unwrap();
        for (room, user) in [("!wa", WA), ("!ig", IG)] {
            s.upsert_room(room, &RoomInfo { name: room, pf: "wa", photo: Some("mxc://h/app"), group: false, peer: Some(user) }).unwrap();
            s.set_members(room, &[(user.into(), room.into(), Some("mxc://h/app".into()))]).unwrap();
        }
        (s, Signer::new(&["k".repeat(24)]))
    }
    fn chat_photo(s: &Store, sig: &Signer, room: &str) -> String { s.chat(room, sig).unwrap().unwrap().photo.unwrap() }

    #[test]
    fn the_main_photo_replaces_the_one_from_the_app() {
        let (s, sig) = store();
        assert!(s.add_photo(WA, "mxc://h/a").unwrap());
        assert!(s.add_photo(WA, "mxc://h/b").unwrap());
        let p = s.person(WA, &sig).unwrap();
        assert_eq!(p.photos.iter().map(|x| x.main).collect::<Vec<_>>(), [true, false]);
        assert!(p.photo.unwrap().contains("/h/a?"));
        assert!(p.accounts[0].photo.as_ref().unwrap().contains("/h/app?"), "the account keeps its own");
        assert!(chat_photo(&s, &sig, "!wa").contains("/h/a?"));
        assert!(chat_photo(&s, &sig, "!ig").contains("/h/app?"), "someone else");

        assert!(s.set_main_photo(WA, Some(p.photos[1].id)).unwrap());
        assert!(chat_photo(&s, &sig, "!wa").contains("/h/b?"));
        assert!(s.set_main_photo(WA, None).unwrap());
        assert!(chat_photo(&s, &sig, "!wa").contains("/h/app?"));
        assert_eq!(s.person(WA, &sig).unwrap().photos.len(), 2);
    }

    #[test]
    fn photos_belong_to_one_person_and_removing_the_main_one_shows_the_apps() {
        let (s, sig) = store();
        s.add_photo(WA, "mxc://h/a").unwrap();
        let id = s.person(WA, &sig).unwrap().photos[0].id;
        assert!(!s.set_main_photo(IG, Some(id)).unwrap());
        assert!(!s.remove_photo(IG, id).unwrap());
        assert!(s.remove_photo(WA, id).unwrap());
        assert!(chat_photo(&s, &sig, "!wa").contains("/h/app?"));
    }

    #[test]
    fn linking_joins_the_photos_under_one_main() {
        let (s, sig) = store();
        s.add_photo(WA, "mxc://h/a").unwrap();
        s.add_photo(IG, "mxc://h/b").unwrap();
        s.link(WA, IG).unwrap();
        let p = s.person(IG, &sig).unwrap();
        assert_eq!(p.photos.iter().map(|x| x.main).collect::<Vec<_>>(), [true, false]);
        assert!(chat_photo(&s, &sig, "!ig").contains("/h/a?"));
    }

    #[test]
    fn groups_show_the_chosen_face_beside_their_messages() {
        let (s, sig) = store();
        s.upsert_room("!club", &RoomInfo { name: "Club", pf: "wa", photo: Some("mxc://h/club"), group: true, peer: None }).unwrap();
        s.set_members("!club", &[(WA.into(), "Oger".into(), Some("mxc://h/app".into()))]).unwrap();
        let content = serde_json::json!({ "msgtype": "m.text", "body": "hi" });
        s.add_event(&crate::store_msgs::NewEvent { room: "!club", id: "$1", ts: 1000, sender: WA, me: false, content: &content }, true).unwrap();
        let face = || s.chat("!club", &sig).unwrap().unwrap().msgs[0].face.clone().unwrap();
        assert!(face().contains("/h/app?"));
        s.add_photo(WA, "mxc://h/a").unwrap();
        assert!(face().contains("/h/a?"));
        assert!(chat_photo(&s, &sig, "!club").contains("/h/club?"));
    }

    #[test]
    fn stops_at_the_most_allowed() {
        let (s, _) = store();
        for i in 0..MAX_PHOTOS { assert!(s.add_photo(WA, &format!("mxc://h/{i}")).unwrap()) }
        assert!(!s.add_photo(WA, "mxc://h/more").unwrap());
    }
}
