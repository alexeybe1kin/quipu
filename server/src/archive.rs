//! Archived chats, as in WhatsApp: kept out of the inbox in their own list, and they stay archived
//! when new messages arrive. One source of truth: the Matrix room tag `m.lowpriority`, which the
//! WhatsApp bridge sets for chats archived on the phone (`archive_tag` in its config) and Quipu sets
//! when the owner archives here. Quipu cannot archive on the phone: bridges do not send tags back.

use crate::App;
use crate::model::Event;
use crate::store::{R, Store};
use rusqlite::params;
use serde_json::Value;
use std::sync::Arc;

pub const TAG: &str = "m.lowpriority";

impl Store {
    /// Sets a chat's archived flag; true when it changed.
    pub fn set_archived(&self, room: &str, on: bool) -> R<bool> {
        Ok(self.0.execute("UPDATE rooms SET archived=?2 WHERE id=?1 AND archived<>?2", params![room, on])? > 0)
    }
}

/// The room's tags (`m.tag` content) arrived: follow the archive tag and tell the apps.
pub fn on_tags(app: &App, room: &str, content: &Value) {
    let on = content["tags"].get(TAG).is_some();
    let changed = app.store().set_archived(room, on).unwrap_or(false);
    if !changed { return }
    let chat = app.store().chat(room, &app.signer).ok().flatten();
    if let Some(chat) = chat { app.emit(Event::Chat { chat }) }
}

/// At start: reads every chat's tags once (the sync only sends tags when they change).
pub async fn load_all(app: Arc<App>) {
    let rooms = app.store().rooms().unwrap_or_default();
    for room in rooms {
        match app.mx.tags(&room).await {
            Ok(v) => on_tags(&app, &room, &v),
            Err(e) => tracing::debug!("tags of {room}: {e}"),
        }
    }
}

/// The owner archives or unarchives a chat in Quipu.
pub async fn set(app: &App, room: &str, on: bool) -> Result<(), crate::matrix::MxError> {
    app.mx.set_tag(room, TAG, on).await?;
    on_tags(app, room, &if on { serde_json::json!({ "tags": { TAG: {} } }) } else { serde_json::json!({ "tags": {} }) });
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::store::{RoomInfo, Store};

    #[test]
    fn archive_flag_changes_once() {
        let s = Store::open(":memory:").unwrap();
        s.upsert_room("!r", &RoomInfo { name: "A", pf: "wa", photo: None, group: true, peer: None }).unwrap();
        assert!(s.set_archived("!r", true).unwrap());
        assert!(!s.set_archived("!r", true).unwrap(), "no change, no event");
        assert!(s.set_archived("!r", false).unwrap());
    }
}
