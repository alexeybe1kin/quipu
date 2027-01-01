//! Who a one-to-one chat is with, and what their own app knows them by (a phone number, a user name).

use crate::App;
use crate::store::{R, Store};
use rusqlite::OptionalExtension;

pub struct Who { pub name: String, pub pf: String, pub peer: Option<String>, pub group: bool, pub ai_off: bool }

impl Store {
    pub fn who(&self, room: &str) -> R<Option<Who>> {
        self.0.query_row("SELECT name, pf, peer, grp, coalesce(ai_off,0) FROM rooms WHERE id=?1", [room],
            |r| Ok(Who { name: r.get(0)?, pf: r.get(1)?, peer: r.get(2)?, group: r.get(3)?, ai_off: r.get(4)? })).optional()
    }
}

/// What the contact's own app knows them by; `good` says whether a list holds what the caller needs.
pub async fn known_ids(app: &App, who: &Who, good: fn(&[String]) -> bool) -> Vec<String> {
    let (Some(peer), Some(bridge)) = (who.peer.as_deref(), app.bridges.find(&who.pf)) else { return Vec::new() };
    let ids = |v: &serde_json::Value| -> Vec<String> { v["identifiers"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect() };
    // "@instagram_123:server" is account 123 on the app.
    let net_id = peer.trim_start_matches('@').split(':').next().and_then(|l| l.split_once('_')).map(|p| p.1).unwrap_or_default();
    if let Ok(v) = app.bridges.resolve(bridge, net_id).await { let h = ids(&v); if good(&h) { return h } }
    let mine = |list: &[serde_json::Value]| list.iter().find(|v| v["mxid"].as_str() == Some(peer)).map(ids).unwrap_or_default();
    if let Ok(list) = app.bridges.contacts(bridge).await { let h = mine(&list); if good(&h) { return h } }
    // Instagram names an account's user name only in a search: search their name and take the entry that is this account.
    app.bridges.search(bridge, &who.name).await.map(|list| mine(&list)).unwrap_or_default()
}

/// The app of a one-to-one chat and what it knows the person by (`tel:…`, `instagram:…`); `None` for a group.
pub async fn identifiers(app: &App, room: &str) -> R<Option<(String, Vec<String>)>> {
    let who = app.store().who(room)?;
    let Some(who) = who.filter(|w| !w.group) else { return Ok(None) };
    let ids = known_ids(app, &who, |ids| !ids.is_empty()).await;
    Ok(Some((who.pf, ids)))
}
