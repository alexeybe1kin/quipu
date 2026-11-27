//! On-device cache: the last known chats and a full-text index of their messages, in one SQLite file
//! in the app's data folder. It lets Quipu open instantly and search offline; the server stays the
//! source of truth. Chats are stored as the same JSON the frontend uses (src/core/types.ts), so this
//! module never needs to change when the UI adds a field.

use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::sync::Mutex;

pub struct Cache(Mutex<Connection>);

#[derive(Serialize)]
pub struct Hit {
    chat_id: String,
    message_id: String,
    snippet: String,
}

impl Cache {
    pub fn open(dir: &Path) -> rusqlite::Result<Self> {
        std::fs::create_dir_all(dir).ok();
        let conn = Connection::open(dir.join("quipu-cache.sqlite"))?;
        Self::init(conn)
    }

    #[cfg(test)]
    fn in_memory() -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> rusqlite::Result<Self> {
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, body TEXT NOT NULL, pos INTEGER NOT NULL);
             CREATE VIRTUAL TABLE IF NOT EXISTS msgs USING fts5(chat_id UNINDEXED, message_id UNINDEXED, text);",
        )?;
        Ok(Cache(Mutex::new(conn)))
    }

    /// Replace the cached chat list (keeps the server's order) and rebuild the search index.
    pub fn save(&self, chats: &[Value]) -> rusqlite::Result<()> {
        let mut conn = self.0.lock().expect("cache lock");
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM chats", [])?;
        tx.execute("DELETE FROM msgs", [])?;
        for (pos, chat) in chats.iter().enumerate() {
            let Some(id) = chat.get("id").and_then(Value::as_str) else { continue };
            tx.execute("INSERT INTO chats (id, body, pos) VALUES (?1, ?2, ?3)", params![id, chat.to_string(), pos as i64])?;
            for m in chat.get("msgs").and_then(Value::as_array).into_iter().flatten() {
                let (Some(mid), Some(text)) = (m.get("id").and_then(Value::as_str), m.get("t").and_then(Value::as_str)) else { continue };
                tx.execute("INSERT INTO msgs (chat_id, message_id, text) VALUES (?1, ?2, ?3)", params![id, mid, text])?;
            }
        }
        tx.commit()
    }

    pub fn load(&self) -> rusqlite::Result<Vec<Value>> {
        let conn = self.0.lock().expect("cache lock");
        let mut stmt = conn.prepare("SELECT body FROM chats ORDER BY pos")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        Ok(rows.filter_map(|r| r.ok()).filter_map(|b| serde_json::from_str(&b).ok()).collect())
    }

    /// Prefix search over every cached message, best match first.
    pub fn search(&self, query: &str, limit: u32) -> rusqlite::Result<Vec<Hit>> {
        let terms: Vec<String> = query
            .split_whitespace()
            .map(|w| w.chars().filter(|c| c.is_alphanumeric()).collect::<String>())
            .filter(|w| !w.is_empty())
            .map(|w| format!("\"{w}\"*"))
            .collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let conn = self.0.lock().expect("cache lock");
        let mut stmt = conn.prepare(
            "SELECT chat_id, message_id, snippet(msgs, 2, '[', ']', '…', 8) FROM msgs WHERE msgs MATCH ?1 ORDER BY rank LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![terms.join(" "), limit], |r| {
            Ok(Hit { chat_id: r.get(0)?, message_id: r.get(1)?, snippet: r.get(2)? })
        })?;
        rows.collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn saves_loads_and_searches() {
        let c = Cache::in_memory().unwrap();
        let chats = vec![
            json!({"id":"maya","msgs":[{"id":"m1","t":"so are we doing tonight or not"}]}),
            json!({"id":"priya","msgs":[{"id":"p1","t":"add the Q3 numbers"}]}),
        ];
        c.save(&chats).unwrap();
        assert_eq!(c.load().unwrap().len(), 2);
        let hits = c.search("toni", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chat_id, "maya");
        assert!(c.search("\"); DROP", 10).unwrap().is_empty());
    }
}
