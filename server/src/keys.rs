//! Service keys the owner enters in Settings > Keys: Google Vision (catfish photo search), GIPHY (GIF search) and
//! Telegram's api_id / api_hash (for the Telegram bridge). Saved in the server's database; the app only ever learns
//! whether each one is set, never the value. A value in the database wins over the same name in server/.env.

use crate::App;
use crate::api::{Res, bad, internal};
use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;

const STORE_KEY: &str = "service_keys";
const MAX_VALUE: usize = 400;

/// A key the app can set: id, the .env name it replaces, a label, a short help line, and its shortest sane length.
pub struct Spec { pub id: &'static str, pub env: &'static str, pub name: &'static str, pub help: &'static str, pub min: usize }

pub const SPECS: &[Spec] = &[
    Spec { id: "vision", env: "QUIPU_VISION_KEY", name: "Google Vision API key", min: 20,
        help: "Catfish check: searches the web for a new person's photo. console.cloud.google.com > Cloud Vision API > Credentials" },
    Spec { id: "giphy", env: "GIPHY_KEY", name: "GIPHY API key", min: 10, help: "GIF and sticker search. developers.giphy.com > Create an app" },
    Spec { id: "tg_id", env: "TG_API_ID", name: "Telegram api_id", min: 3, help: "my.telegram.org > API development tools (a number)" },
    Spec { id: "tg_hash", env: "TG_API_HASH", name: "Telegram api_hash", min: 16, help: "my.telegram.org > API development tools" },
];

fn spec(id: &str) -> Option<&'static Spec> { SPECS.iter().find(|s| s.id == id) }

fn saved(app: &App) -> BTreeMap<String, String> {
    app.store().get(STORE_KEY).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn pick(s: &Spec, db: &BTreeMap<String, String>) -> Option<String> {
    db.get(s.id).cloned().or_else(|| std::env::var(s.env).ok()).map(|k| k.trim().to_string()).filter(|k| k.len() >= s.min)
}

/// The key for `id`: the saved one, else the .env value, else None.
pub fn lookup(app: &App, id: &str) -> Option<String> { spec(id).and_then(|s| pick(s, &saved(app))) }

#[derive(Serialize)]
struct KeyView { id: &'static str, name: &'static str, help: &'static str, set: bool, #[serde(rename = "fromFile")] from_file: bool }

fn view(app: &App) -> Vec<KeyView> {
    let db = saved(app);
    SPECS.iter().map(|s| {
        let set = pick(s, &db).is_some();
        KeyView { id: s.id, name: s.name, help: s.help, set, from_file: set && !db.contains_key(s.id) }
    }).collect()
}

/// Checks a change (`{ id: value }`, empty value = remove) and merges it into the saved keys. Pure, so it can be tested.
fn apply(mut old: BTreeMap<String, String>, p: BTreeMap<String, String>) -> Result<BTreeMap<String, String>, String> {
    for (id, v) in p {
        let s = spec(&id).ok_or_else(|| format!("Unknown key {id}"))?;
        let v = v.trim().to_string();
        if v.is_empty() { old.remove(&id); continue }
        if v.len() > MAX_VALUE || v.len() < s.min || v.chars().any(char::is_whitespace) { return Err(format!("That doesn't look like a {}", s.name)) }
        if id == "tg_id" && !v.chars().all(|c| c.is_ascii_digit()) { return Err("Telegram api_id is a number".into()) }
        old.insert(id, v);
    }
    Ok(old)
}

async fn list(State(app): State<Arc<App>>) -> Json<Vec<KeyView>> { Json(view(&app)) }

async fn put(State(app): State<Arc<App>>, Json(p): Json<BTreeMap<String, String>>) -> Res<Json<Vec<KeyView>>> {
    let names: Vec<String> = p.keys().cloned().collect();
    let next = apply(saved(&app), p).map_err(|e| bad(&e))?;
    app.store().set(STORE_KEY, &serde_json::to_string(&next).map_err(internal)?).map_err(internal)?;
    tracing::info!("keys: changed {}", names.join(", ")); // names only, never values
    Ok(Json(view(&app)))
}

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/keys", get(list).put(put)) }

#[cfg(test)]
mod tests {
    use super::*;

    fn m(pairs: &[(&str, &str)]) -> BTreeMap<String, String> { pairs.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect() }

    #[test]
    fn saves_clears_and_refuses() {
        let k = "A".repeat(39);
        let got = apply(BTreeMap::new(), m(&[("vision", &format!("  {k} ")), ("tg_id", "12345")])).unwrap();
        assert_eq!(got.get("vision").map(String::as_str), Some(k.as_str()));
        assert_eq!(got.get("tg_id").map(String::as_str), Some("12345"));
        let cleared = apply(got, m(&[("vision", "")])).unwrap();
        assert!(!cleared.contains_key("vision") && cleared.contains_key("tg_id"));
        assert!(apply(BTreeMap::new(), m(&[("nope", "x")])).is_err());
        assert!(apply(BTreeMap::new(), m(&[("tg_id", "12a45")])).is_err());
        assert!(apply(BTreeMap::new(), m(&[("vision", "short")])).is_err());
        assert!(apply(BTreeMap::new(), m(&[("tg_hash", "has space in it, yes")])).is_err());
    }
}
