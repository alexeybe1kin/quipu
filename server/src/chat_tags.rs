//! The owner's tags on chats ("gym", "landlord"): free words to find a person by. Kept on the server, so
//! every device has them. Search by tag happens in the app.

use crate::App;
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

type Tags = BTreeMap<String, Vec<String>>;

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/chat-tags", get(all)).route("/v1/chat-tags/{chat}", put(set))
}

fn load(app: &App) -> Res<Tags> {
    Ok(app.store().get(KEY).map_err(internal)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

/// Tags as kept: lower case, no leading #, spaces squeezed, no repeats. None when one is too long or there are too many.
fn clean(tags: &[String]) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let t = t.trim().trim_start_matches('#').split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
        if t.is_empty() || out.contains(&t) { continue }
        if t.chars().count() > MAX_CHARS { return None }
        out.push(t);
    }
    (out.len() <= MAX_TAGS).then_some(out)
}

/// `GET /v1/chat-tags`: every chat that has tags.
async fn all(State(app): State<Arc<App>>) -> Res<Json<Tags>> { Ok(Json(load(&app)?)) }

#[derive(Deserialize)]
struct Body { tags: Vec<String> }

/// `PUT /v1/chat-tags/{chat}`: replaces that chat's tags; answers the tags as kept.
async fn set(State(app): State<Arc<App>>, Path(chat): Path<String>, Json(b): Json<Body>) -> Res<Json<Vec<String>>> {
    if chat.is_empty() || chat.len() > MAX_ID { return Err(bad("Unknown chat")) }
    let tags = clean(&b.tags).ok_or_else(|| bad("Up to 12 tags, 24 letters each"))?;
    let mut all = load(&app)?;
    if tags.is_empty() { all.remove(&chat); } else { all.insert(chat, tags.clone()); }
    let text = serde_json::to_string(&all).map_err(internal)?;
    app.store().set(KEY, &text).map_err(internal)?;
    Ok(Json(tags))
}

#[cfg(test)]
mod tests {
    use super::clean;
    fn v(a: &[&str]) -> Vec<String> { a.iter().map(|s| s.to_string()).collect() }

    #[test]
    fn tags_are_tidied_and_not_repeated() {
        assert_eq!(clean(&v(&[" #Gym ", "gym", "old   friend", ""])), Some(v(&["gym", "old friend"])));
    }

    #[test]
    fn too_long_or_too_many_is_refused() {
        assert_eq!(clean(&v(&["a".repeat(25).as_str()])), None);
        let many: Vec<String> = (0..13).map(|i| format!("t{i}")).collect();
        assert_eq!(clean(&many), None);
    }
}
