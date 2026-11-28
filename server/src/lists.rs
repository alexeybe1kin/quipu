//! The owner's own chat lists (like WhatsApp's Lists: Family, Friends, Judo...), shown as filter
//! chips. WhatsApp's lists do not come through the bridge, so these live only in Quipu. A chat can
//! be in several lists. Every change answers with all lists and tells the open apps.

use crate::App;
use crate::api::{Res, bad, internal};
use crate::model::Event;
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::routing::{get, patch};
use axum::{Json, Router};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS lists(id INTEGER PRIMARY KEY, name TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS list_chats(list INTEGER NOT NULL, room TEXT NOT NULL, PRIMARY KEY(list, room));";

const MAX_LISTS: i64 = 30;
const MAX_NAME: usize = 40;

#[derive(Serialize, Clone, Debug)]
pub struct ChatList {
    pub id: String,
    pub name: String,
    /// The chats in it (room ids).
    pub chats: Vec<String>,
}

impl Store {
    pub fn lists(&self) -> R<Vec<ChatList>> {
        let heads: Vec<(i64, String)> = self.0.prepare("SELECT id, name FROM lists ORDER BY pos, id")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<R<_>>()?;
        heads.into_iter().map(|(id, name)| {
            let chats = self.0.prepare("SELECT room FROM list_chats WHERE list=?1 ORDER BY rowid")?
                .query_map([id], |r| r.get(0))?.collect::<R<Vec<String>>>()?;
            Ok(ChatList { id: id.to_string(), name, chats })
        }).collect()
    }
    fn name_taken(&self, name: &str, except: i64) -> R<bool> {
        self.0.query_row("SELECT 1 FROM lists WHERE lower(name)=lower(?1) AND id<>?2", params![name, except], |_| Ok(())).optional().map(|o| o.is_some())
    }
    fn create_list(&self, name: &str) -> R<i64> {
        let pos: i64 = self.0.query_row("SELECT coalesce(max(pos),0)+1 FROM lists", [], |r| r.get(0))?;
        self.0.execute("INSERT INTO lists(name,pos) VALUES(?1,?2)", params![name, pos])?;
        Ok(self.0.last_insert_rowid())
    }
    fn rename_list(&self, id: i64, name: &str) -> R<bool> { Ok(self.0.execute("UPDATE lists SET name=?2 WHERE id=?1", params![id, name])? > 0) }
    /// Replaces the chats in a list (unknown chats are skipped).
    fn set_list_chats(&self, id: i64, chats: &[String]) -> R<()> {
        self.0.execute("DELETE FROM list_chats WHERE list=?1", [id])?;
        for room in chats {
            if self.has_room(room)? { self.0.execute("INSERT OR IGNORE INTO list_chats(list,room) VALUES(?1,?2)", params![id, room])?; }
        }
        Ok(())
    }
    fn delete_list(&self, id: i64) -> R<bool> {
        self.0.execute("DELETE FROM list_chats WHERE list=?1", [id])?;
        Ok(self.0.execute("DELETE FROM lists WHERE id=?1", [id])? > 0)
    }
    fn list_count(&self) -> R<i64> { self.0.query_row("SELECT count(*) FROM lists", [], |r| r.get(0)) }
}

/// A trimmed name of 1 to 40 characters that no other list has.
fn clean_name(store: &Store, name: &str, except: i64) -> Res<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME { return Err(bad("A list name is 1 to 40 characters")) }
    if store.name_taken(name, except).map_err(internal)? { return Err(bad("There is already a list with that name")) }
    Ok(name.to_string())
}

/// Answers with all lists and tells every open app.
fn changed(app: &App) -> Res<Json<Vec<ChatList>>> {
    let lists = app.store().lists().map_err(internal)?;
    app.emit(Event::Lists { lists: lists.clone() });
    Ok(Json(lists))
}

fn list_id(id: &str) -> Res<i64> { id.parse().map_err(|_| (axum::http::StatusCode::NOT_FOUND, "No such list".into())) }

async fn all(State(app): State<Arc<App>>) -> Res<Json<Vec<ChatList>>> { app.store().lists().map(Json).map_err(internal) }

#[derive(Deserialize)]
struct NewList { name: String, #[serde(default)] chats: Vec<String> }

async fn create(State(app): State<Arc<App>>, Json(b): Json<NewList>) -> Res<Json<Vec<ChatList>>> {
    {
        let store = app.store();
        if store.list_count().map_err(internal)? >= MAX_LISTS { return Err(bad("You have the most lists Quipu keeps (30)")) }
        let name = clean_name(&store, &b.name, 0)?;
        let id = store.create_list(&name).map_err(internal)?;
        store.set_list_chats(id, &b.chats).map_err(internal)?;
    }
    changed(&app)
}

#[derive(Deserialize)]
struct ListPatch { name: Option<String>, chats: Option<Vec<String>> }

async fn update(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<ListPatch>) -> Res<Json<Vec<ChatList>>> {
    let id = list_id(&id)?;
    {
        let store = app.store();
        if let Some(n) = &b.name {
            let name = clean_name(&store, n, id)?;
            if !store.rename_list(id, &name).map_err(internal)? { return Err((axum::http::StatusCode::NOT_FOUND, "No such list".into())) }
        }
        if let Some(chats) = &b.chats { store.set_list_chats(id, chats).map_err(internal)? }
    }
    changed(&app)
}

async fn remove(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<Json<Vec<ChatList>>> {
    let id = list_id(&id)?;
    if !app.store().delete_list(id).map_err(internal)? { return Err((axum::http::StatusCode::NOT_FOUND, "No such list".into())) }
    changed(&app)
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/lists", get(all).post(create)).route("/v1/lists/{id}", patch(update).delete(remove))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::RoomInfo;

    #[test]
    fn lists_keep_their_chats_and_names() {
        let s = Store::open(":memory:").unwrap();
        s.upsert_room("!a", &RoomInfo { name: "A", pf: "wa", photo: None, group: false, peer: None }).unwrap();
        let id = s.create_list("Judo").unwrap();
        s.set_list_chats(id, &["!a".into(), "!gone".into()]).unwrap();
        assert_eq!(s.lists().unwrap()[0].chats, vec!["!a".to_string()], "unknown chats are skipped");
        assert!(clean_name(&s, " judo ", 0).is_err(), "names are unique, any case");
        assert!(clean_name(&s, "Judo", id).is_ok(), "keeping its own name is fine");
        assert!(clean_name(&s, "  ", 0).is_err());
        assert!(s.delete_list(id).unwrap());
        assert!(s.lists().unwrap().is_empty());
    }
}
