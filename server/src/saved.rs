//! Saved for later: videos the owner found while scrolling (the Feed tab) and put aside for one person, to send
//! when the conversation fits. Nothing is sent from here: the app puts the link in that chat's message box.

use crate::App;
use crate::api::{Res, bad, internal};
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get};
use axum::{Json, Router};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS saved(id INTEGER PRIMARY KEY, chat TEXT NOT NULL, url TEXT NOT NULL,
    ts INTEGER NOT NULL, UNIQUE(chat, url));";

const MAX_URL: usize = 500;
const MAX_PER_CHAT: i64 = 100;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Saved { pub id: i64, pub chat: String, pub url: String, pub ts: i64 }

/// Only video links from the apps the Feed shows.
pub fn video_url(u: &str) -> bool {
    let u = u.trim();
    u.len() <= MAX_URL && (u.starts_with("https://www.tiktok.com/") || u.starts_with("https://www.instagram.com/"))
        && !u.contains(char::is_whitespace)
}

impl Store {
    pub fn saved_list(&self) -> R<Vec<Saved>> {
        self.0.prepare("SELECT id, chat, url, ts FROM saved ORDER BY ts")?
            .query_map([], |r| Ok(Saved { id: r.get(0)?, chat: r.get(1)?, url: r.get(2)?, ts: r.get(3)? }))?.collect()
    }
    /// Saves a video for a chat; saving the same link again keeps one. False when the chat already has the most.
    pub fn save_for(&self, chat: &str, url: &str, ts: i64) -> R<bool> {
        let n: i64 = self.0.query_row("SELECT count(*) FROM saved WHERE chat=?1", [chat], |r| r.get(0))?;
        if n >= MAX_PER_CHAT { return Ok(false) }
        self.0.execute("INSERT OR IGNORE INTO saved(chat, url, ts) VALUES(?1, ?2, ?3)", params![chat, url, ts])?;
        Ok(true)
    }
    pub fn saved_remove(&self, id: i64) -> R<bool> { Ok(self.0.execute("DELETE FROM saved WHERE id=?1", [id])? > 0) }
}

#[derive(Deserialize)]
struct Add { chat: String, url: String }

/// GET /v1/saved: every saved video, oldest first.
async fn list(State(app): State<Arc<App>>) -> Res<Json<Vec<Saved>>> {
    Ok(Json(app.store().saved_list().map_err(internal)?))
}

/// POST /v1/saved `{chat, url}`: put a video aside for that chat.
async fn add(State(app): State<Arc<App>>, Json(b): Json<Add>) -> Res<Json<Vec<Saved>>> {
    let url = b.url.trim();
    if !video_url(url) { return Err(bad("Only TikTok and Instagram links can be saved")) }
    let store = app.store();
    let known: bool = store.0.query_row("SELECT count(*) FROM rooms WHERE id=?1", [&b.chat], |r| r.get::<_, i64>(0))
        .map_err(internal)? > 0;
    if !known { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    if !store.save_for(&b.chat, url, crate::when::now_ms()).map_err(internal)? {
        return Err(bad("This person already has 100 saved videos"));
    }
    Ok(Json(store.saved_list().map_err(internal)?))
}

/// DELETE /v1/saved/{id}: used or no longer wanted.
async fn remove(State(app): State<Arc<App>>, Path(id): Path<i64>) -> Res<Json<Vec<Saved>>> {
    let store = app.store();
    store.saved_remove(id).map_err(internal)?;
    Ok(Json(store.saved_list().map_err(internal)?))
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/saved", get(list).post(add)).route("/v1/saved/{id}", delete(remove))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_once_per_chat_and_removes() {
        let s = Store::open(":memory:").unwrap();
        let u = "https://www.tiktok.com/@/video/1";
        assert!(s.save_for("!a", u, 1).unwrap());
        assert!(s.save_for("!a", u, 2).unwrap());
        assert!(s.save_for("!b", u, 3).unwrap());
        let l = s.saved_list().unwrap();
        assert_eq!(l.len(), 2);
        assert!(s.saved_remove(l[0].id).unwrap());
        assert_eq!(s.saved_list().unwrap().len(), 1);
    }

    #[test]
    fn only_video_links() {
        assert!(video_url("https://www.tiktok.com/@x/video/1"));
        assert!(!video_url("https://evil.example/x"));
        assert!(!video_url("https://www.tiktok.com/a b"));
    }
}
