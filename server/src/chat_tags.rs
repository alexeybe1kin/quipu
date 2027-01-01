//! The owner's tags on chats ("gym", "landlord"): free words to find a person by. Kept on the server, so
//! every device has them. A person's linked accounts share their tags. Search by tag happens in the app.

use crate::App;
use crate::store::{R, Store};
use crate::api::{Res, bad, internal};
use axum::extract::{Path, State};
use axum::routing::{get, put};
use axum::{Json, Router};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::Arc;

const KEY: &str = "chat_tags";
const MAX_TAGS: usize = 12;
const MAX_CHARS: usize = 24;
const MAX_ID: usize = 300;

pub(crate) type Tags = BTreeMap<String, Vec<String>>;

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/chat-tags", get(all)).route("/v1/chat-tags/{chat}", put(set))
}

fn load(app: &App) -> Res<Tags> {
    Ok(app.store().get(KEY).map_err(internal)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

impl Store {
    /// The one-to-one chats with the same person as this chat, on every linked app (the chat itself included).
    fn person_chats(&self, chat: &str) -> R<Vec<String>> {
        let mut out: Vec<String> = self.0.prepare(
            "SELECT o.id FROM rooms c JOIN accounts a ON a.user=c.peer JOIN accounts b ON b.person=a.person
             JOIN rooms o ON o.peer=b.user AND o.grp=0 WHERE c.id=?1 AND c.grp=0",
        )?.query_map([chat], |r| r.get(0))?.collect::<R<_>>()?;
        if !out.iter().any(|c| c == chat) { out.push(chat.to_string()) }
        Ok(out)
    }

    /// Every chat's tags, with those of the person's other chats added (accounts tagged before they were linked).
    pub(crate) fn shared_tags(&self, kept: &Tags) -> R<Tags> {
        let mut out = Tags::new();
        for (chat, tags) in kept {
            for other in self.person_chats(chat)? {
                let to = out.entry(other).or_default();
                for t in tags { if !to.contains(t) { to.push(t.clone()) } }
            }
        }
        Ok(out)
    }
}

/// Tags as kept: lower case, no leading #, spaces squeezed, no repeats. None when one is too long or there are more than `most`.
fn clean(tags: &[String], most: usize) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let t = t.trim().trim_start_matches('#').split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
        if t.is_empty() || out.contains(&t) { continue }
        if t.chars().count() > MAX_CHARS { return None }
        out.push(t);
    }
    (out.len() <= most).then_some(out)
}

/// `GET /v1/chat-tags`: every chat that has tags.
async fn all(State(app): State<Arc<App>>) -> Res<Json<Tags>> {
    let kept = load(&app)?;
    app.store().shared_tags(&kept).map(Json).map_err(internal)
}

#[derive(Deserialize)]
struct Body { tags: Vec<String> }

/// `PUT /v1/chat-tags/{chat}`: replaces the tags of that chat and of the same person's other chats; answers the tags as kept.
async fn set(State(app): State<Arc<App>>, Path(chat): Path<String>, Json(b): Json<Body>) -> Res<Json<Vec<String>>> {
    if chat.is_empty() || chat.len() > MAX_ID { return Err(bad("Unknown chat")) }
    let mut all = load(&app)?;
    // Linking two tagged accounts can add up to more than the limit: taking tags off one by one must still work.
    let now = app.store().shared_tags(&all).map_err(internal)?.get(&chat).map_or(0, Vec::len);
    let tags = clean(&b.tags, MAX_TAGS.max(now)).ok_or_else(|| bad("Up to 12 tags, 24 letters each"))?;
    for c in app.store().person_chats(&chat).map_err(internal)? {
        if tags.is_empty() { all.remove(&c); } else { all.insert(c, tags.clone()); }
    }
    let text = serde_json::to_string(&all).map_err(internal)?;
    app.store().set(KEY, &text).map_err(internal)?;
    Ok(Json(tags))
}

#[cfg(test)]
mod tests {
    use super::{MAX_TAGS, Tags, clean};
    use crate::store::{RoomInfo, Store};
    fn v(a: &[&str]) -> Vec<String> { a.iter().map(|s| s.to_string()).collect() }

    #[test]
    fn tags_are_tidied_and_not_repeated() {
        assert_eq!(clean(&v(&[" #Gym ", "gym", "old   friend", ""]), MAX_TAGS), Some(v(&["gym", "old friend"])));
    }

    #[test]
    fn too_long_or_too_many_is_refused() {
        assert_eq!(clean(&v(&["a".repeat(25).as_str()]), MAX_TAGS), None);
        let many: Vec<String> = (0..13).map(|i| format!("t{i}")).collect();
        assert_eq!(clean(&many, MAX_TAGS), None);
    }

    #[test]
    fn linked_accounts_share_their_tags() {
        let s = Store::open(":memory:").unwrap();
        for (room, user, group) in [("!wa", "@whatsapp_1:h", false), ("!ig", "@meta_2:h", false), ("!club", "@meta_2:h", true)] {
            s.upsert_room(room, &RoomInfo { name: room, pf: "wa", photo: None, group, peer: Some(user) }).unwrap();
        }
        let kept: Tags = [("!wa".to_string(), v(&["gym", "judo"])), ("!ig".to_string(), v(&["judo", "work"])), ("!club".to_string(), v(&["books"]))].into();
        assert_eq!(s.shared_tags(&kept).unwrap(), kept, "not linked yet");
        s.link("@whatsapp_1:h", "@meta_2:h").unwrap();
        let shared = s.shared_tags(&kept).unwrap();
        for chat in ["!wa", "!ig"] {
            let mut t = shared[chat].clone();
            t.sort();
            assert_eq!(t, v(&["gym", "judo", "work"]));
        }
        assert_eq!(shared["!club"], v(&["books"]));
        assert_eq!(s.person_chats("!gone").unwrap(), v(&["!gone"]));
    }
}
