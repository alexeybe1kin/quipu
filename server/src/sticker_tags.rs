//! Finding a sticker by a word. The AI model looks at each sticker from the owner's chats once and writes
//! English tags with a strength each ("laughing" 0.9, "cat" 0.6). Search scores stickers by the typed words;
//! words in another alphabet are translated to English first. Tags are kept on the server.

use crate::App;
use crate::ai_model::{Conf, authed};
use crate::api::{Res, internal};
use crate::stickers::{SEEN_SCAN, Sticker, id_of, library};
use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use base64ct::{Base64, Encoding};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const TAGS: &str = "sticker_tags";          // sticker key -> [[tag, strength]]
const FAILED: &str = "sticker_tags_failed"; // keys the model could not tag (not asked again)
const ERROR: &str = "sticker_tags_error";   // why the last run stopped early
const ON: &str = "sticker_tags_on";         // "1": new stickers are tagged as they arrive
const MAX_BYTES: usize = 3 * 1024 * 1024;
const MAX_TAGS: usize = 40;
const MIN_STRENGTH: f32 = 0.25;
const PAUSE: Duration = Duration::from_millis(250);
const LIMIT: Duration = Duration::from_secs(90);
const SHOW: usize = 12;
const KINDS: &[&str] = &["image/webp", "image/png", "image/jpeg", "image/gif"];

static WORKING: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);

const SYSTEM: &str = "You tag one chat sticker so its owner can find it by typing a word. \
Answer with JSON only: {\"tags\": [[\"word\", strength], ...]}. \
Give 25 to 40 tags, in English only, lower case, one or two words each, the strongest first. Cover: the feeling or \
reaction it shows; the moment someone would send it (agreeing, mocking, tired, flirting, celebrating, awkward...); what \
is in the picture (who or what, the pose, objects); any text written on it, translated to English; and the slang \
people type in that moment (lol, bruh, mood, nah). strength is 0.3 to 1.0: how strongly the sticker says that.";

type Tags = BTreeMap<String, Vec<(String, f32)>>;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/stickers/tags", get(status).post(start).delete(stop))
        .route("/v1/stickers/search", get(search))
}

/// One sticker's key: its byte size and sides (the bridge uploads the same picture again each time it is sent,
/// so the address changes and these do not); the address when the size is unknown.
fn key_of(c: &Value) -> Option<String> {
    let n = |f: &str| c["info"][f].as_u64().unwrap_or(0);
    if n("size") > 0 { Some(format!("{}-{}-{}", n("size"), n("w"), n("h"))) } else { c["url"].as_str().and_then(id_of) }
}

fn load_tags(app: &App) -> Res<Tags> {
    Ok(app.store().get(TAGS).map_err(internal)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}
fn load_failed(app: &App) -> Res<BTreeSet<String>> {
    Ok(app.store().get(FAILED).map_err(internal)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}
fn lib(app: &App) -> Res<Vec<(String, Value, usize)>> {
    Ok(library(app.store().seen_stickers(SEEN_SCAN).map_err(internal)?))
}

#[derive(Serialize)]
struct Status { total: usize, tagged: usize, failed: usize, working: bool, ready: bool, #[serde(skip_serializing_if = "Option::is_none")] error: Option<String> }

fn view(app: &Arc<App>) -> Res<Status> {
    let ready = crate::ai_model::load(app).ready(); // before the store: load locks it
    let (tags, failed) = (load_tags(app)?, load_failed(app)?);
    let keys: Vec<String> = lib(app)?.iter().filter_map(|(_, c, _)| key_of(c)).collect();
    let error = app.store().get(ERROR).map_err(internal)?.filter(|e| !e.is_empty());
    Ok(Status { total: keys.len(), tagged: keys.iter().filter(|k| tags.contains_key(*k)).count(),
        failed: keys.iter().filter(|k| failed.contains(*k)).count(), working: WORKING.load(Ordering::SeqCst), ready, error })
}

/// `GET /v1/stickers/tags`: how many stickers can be found by a word, and whether tagging is running.
async fn status(State(app): State<Arc<App>>) -> Res<Json<Status>> { view(&app).map(Json) }

/// `POST /v1/stickers/tags`: tags every sticker that has no tags yet, and from now on new ones as they arrive.
async fn start(State(app): State<Arc<App>>) -> Res<Json<Status>> {
    app.store().set(ON, "1").map_err(internal)?;
    kick(&app);
    view(&app).map(Json)
}

/// `DELETE /v1/stickers/tags`: stops tagging (the tags made so far stay).
async fn stop(State(app): State<Arc<App>>) -> Res<Json<Status>> {
    app.store().set(ON, "").map_err(internal)?;
    STOP.store(true, Ordering::SeqCst);
    view(&app).map(Json)
}

fn kick(app: &Arc<App>) {
    if WORKING.swap(true, Ordering::SeqCst) { return }
    STOP.store(false, Ordering::SeqCst);
    tokio::spawn(run(app.clone()));
}

/// What became of one sticker.
enum Outcome { Tagged(Vec<(String, f32)>), Unreadable, Halt(String) }

async fn run(app: Arc<App>) {
    let conf = crate::ai_model::load(&app);
    let mut error = String::new();
    if !conf.ready() { error = "noai".into() }
    let todo = match (lib(&app), load_tags(&app), load_failed(&app)) {
        (Ok(l), Ok(t), Ok(f)) => l.into_iter().filter_map(|(_, c, _)| key_of(&c).map(|k| (k, c)))
            .filter(|(k, _)| !t.contains_key(k) && !f.contains(k)).collect::<Vec<_>>(),
        _ => vec![],
    };
    for (key, content) in todo {
        if !error.is_empty() || STOP.load(Ordering::SeqCst) { break }
        match tag_one(&app, &conf, &content).await {
            Outcome::Tagged(tags) => keep(&app, TAGS, |all: &mut Tags| { all.insert(key.clone(), tags.clone()); }),
            Outcome::Unreadable => keep(&app, FAILED, |all: &mut BTreeSet<String>| { all.insert(key.clone()); }),
            Outcome::Halt(e) => error = e,
        }
        tokio::time::sleep(PAUSE).await;
    }
    if let Err(e) = app.store().set(ERROR, &error) { tracing::error!("sticker tags: {e}") }
    WORKING.store(false, Ordering::SeqCst);
}

/// Reads one kept value, changes it and writes it back, under one lock.
fn keep<T: Default + Serialize + for<'a> Deserialize<'a>>(app: &App, k: &str, change: impl FnOnce(&mut T)) {
    let store = app.store();
    let mut all: T = store.get(k).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    change(&mut all);
    match serde_json::to_string(&all) {
        Ok(s) => if let Err(e) = store.set(k, &s) { tracing::error!("sticker tags: {e}") },
        Err(e) => tracing::error!("sticker tags: {e}"),
    }
}

async fn tag_one(app: &Arc<App>, conf: &Conf, content: &Value) -> Outcome {
    let kind = content["info"]["mimetype"].as_str().unwrap_or("image/webp");
    if !KINDS.contains(&kind) { return Outcome::Unreadable }
    let Some((server, id)) = content["url"].as_str().and_then(|u| u.strip_prefix("mxc://")).and_then(|u| u.split_once('/')) else { return Outcome::Unreadable };
    let bytes = match app.mx.media(server, id, None, None).await {
        Ok(r) if r.status().is_success() => match r.bytes().await { Ok(b) => b, Err(_) => return Outcome::Unreadable },
        Ok(_) => return Outcome::Unreadable, // the picture is gone from the message server
        Err(e) => return Outcome::Halt(format!("The message server did not answer: {e}")),
    };
    if bytes.is_empty() || bytes.len() > MAX_BYTES { return Outcome::Unreadable }
    match ask(conf, kind, &Base64::encode_string(&bytes)).await {
        Ok(text) => parse(&text).map(Outcome::Tagged).unwrap_or(Outcome::Unreadable),
        Err(Refused::ThisOne) => Outcome::Unreadable,
        Err(Refused::Everything(e)) => Outcome::Halt(e),
    }
}

enum Refused { ThisOne, Everything(String) }

/// One picture to the saved model. A model that cannot take this picture answers 400 or 422: only this sticker fails.
async fn ask(conf: &Conf, kind: &str, b64: &str) -> Result<String, Refused> {
    let all = |e: String| Refused::Everything(e);
    let http = reqwest::Client::builder().timeout(LIMIT).build().map_err(|e| all(e.to_string()))?;
    let local = conf.is_local();
    let req = if local {
        http.post(format!("{}/api/chat", conf.url)).json(&json!({ "model": conf.model, "stream": false, "format": "json", "keep_alive": "30m",
            "messages": [{ "role": "system", "content": SYSTEM }, { "role": "user", "content": "Tag this sticker.", "images": [b64] }] }))
    } else {
        authed(http.post(format!("{}/chat/completions", conf.url)), conf).json(&json!({ "model": conf.model, "stream": false, "max_tokens": 900,
            "messages": [{ "role": "system", "content": SYSTEM }, { "role": "user", "content": [
                { "type": "image_url", "image_url": { "url": format!("data:{kind};base64,{b64}") } },
                { "type": "text", "text": "Tag this sticker." }] }] }))
    };
    let res = req.send().await.map_err(|e| all(format!("{}: {}", conf.name(), e.without_url())))?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|_| Refused::ThisOne)?;
    if status.as_u16() == 400 || status.as_u16() == 422 || status.as_u16() == 413 { return Err(Refused::ThisOne) }
    if !status.is_success() {
        return Err(all(format!("{} answered {status}: {}", conf.name(), v["error"]["message"].as_str().or(v["error"].as_str()).unwrap_or(""))));
    }
    let text = if local { v["message"]["content"].as_str() } else { v["choices"][0]["message"]["content"].as_str() };
    text.map(str::to_string).ok_or(Refused::ThisOne)
}

/// The model's tags, tidied: lower case, plain letters, digits and spaces, strongest first, no repeats.
fn parse(answer: &str) -> Option<Vec<(String, f32)>> {
    let (a, b) = (answer.find('{')?, answer.rfind('}')?);
    let v: Value = serde_json::from_str(answer.get(a..=b)?).ok()?;
    let mut out: Vec<(String, f32)> = Vec::new();
    for t in v["tags"].as_array()? {
        let Some(word) = t[0].as_str() else { continue };
        let word = word.trim().to_lowercase();
        let strength = t[1].as_f64().unwrap_or(0.5).clamp(0.0, 1.0) as f32;
        let plain = !word.is_empty() && word.len() <= 30 && word.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '\'' || c == '-');
        if !plain || strength < MIN_STRENGTH || out.iter().any(|(w, _)| *w == word) { continue }
        out.push((word, strength));
    }
    out.sort_by(|x, y| y.1.total_cmp(&x.1));
    out.truncate(MAX_TAGS);
    (!out.is_empty()).then_some(out)
}

const SKIP: &[&str] = &["a", "an", "the", "i", "im", "me", "my", "you", "to", "is", "it", "and", "of", "so", "in", "on", "at", "this", "that"];

/// The words to look for in what was typed.
fn words(q: &str) -> Vec<String> {
    q.to_lowercase().split(|c: char| !c.is_alphanumeric() && c != '\'').map(|w| w.replace('\'', ""))
        .filter(|w| !w.is_empty() && !SKIP.contains(&w.as_str())).take(6).collect()
}

/// How well a sticker's tags answer the typed words: each word counts once, by its best tag.
fn score(tags: &[(String, f32)], words: &[String]) -> f32 {
    let phrase = words.join(" ");
    let mut total = 0.0;
    for w in words {
        let mut best = 0.0f32;
        for (tag, s) in tags {
            let hit = if tag == w || *tag == phrase { 1.0 }
                else if tag.split(' ').any(|p| p == w) { 0.9 }
                else if w.len() >= 3 && tag.split(' ').any(|p| p.starts_with(w.as_str())) { 0.7 }
                else if w.len() >= 4 && tag.contains(w.as_str()) { 0.4 }
                else { 0.0 };
            best = best.max(hit * s);
        }
        total += best;
    }
    total
}

#[derive(Deserialize)]
struct Find { q: String }
#[derive(Serialize)]
struct Found { stickers: Vec<Sticker>, tagged: usize }

/// `GET /v1/stickers/search?q=`: the owner's stickers that fit the words, best first. `tagged`: how many
/// stickers have tags at all (0: the app falls back to its other source).
async fn search(State(app): State<Arc<App>>, Query(f): Query<Find>) -> Res<Json<Found>> {
    let tags = load_tags(&app)?;
    let on = app.store().get(ON).map_err(internal)?.is_some_and(|v| v == "1");
    let library = lib(&app)?;
    if on && library.iter().filter_map(|(_, c, _)| key_of(c)).any(|k| !tags.contains_key(&k)) { kick(&app) } // new stickers arrived
    let typed: String = f.q.trim().chars().take(60).collect();
    if tags.is_empty() || typed.is_empty() { return Ok(Json(Found { stickers: vec![], tagged: tags.len() })) }
    // Tags are English: words in another alphabet are translated first (the answer is kept, so once per phrase).
    let english = if typed.chars().any(|c| c.is_alphabetic() && !c.is_ascii()) {
        crate::translate::into(&app, &typed, "en").await.map(|d| d.text).unwrap_or(typed)
    } else { typed };
    let want = words(&english);
    let mut hits: Vec<(f32, usize, Sticker)> = library.into_iter().filter_map(|(msg, c, count)| {
        let s = score(tags.get(&key_of(&c)?)?, &want);
        if s <= 0.0 { return None }
        let url = c["url"].as_str()?;
        let side = |k: &str| c["info"][k].as_u64().unwrap_or(160);
        Some((s, count, Sticker { id: id_of(url)?, src: app.signer.path(url, None)?, w: side("w"), h: side("h"), msg: Some(msg) }))
    }).collect();
    hits.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.1.cmp(&a.1)));
    Ok(Json(Found { stickers: hits.into_iter().take(SHOW).map(|h| h.2).collect(), tagged: tags.len() }))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn t(a: &[(&str, f32)]) -> Vec<(String, f32)> { a.iter().map(|(w, s)| (w.to_string(), *s)).collect() }

    #[test]
    fn reads_tags_strongest_first_and_drops_what_is_not_plain_english() {
        let got = parse("```json\n{\"tags\": [[\"Cat\", 0.5], [\"laughing\", 0.9], [\"חתול\", 0.9], [\"weak\", 0.1], [\"cat\", 0.8]]}\n```");
        assert_eq!(got, Some(t(&[("laughing", 0.9), ("cat", 0.5)])));
        assert_eq!(parse("no idea"), None);
        assert_eq!(parse("{\"tags\": []}"), None);
    }

    #[test]
    fn a_whole_word_beats_a_part_of_one_and_strength_counts() {
        let w = words("so tired");
        assert_eq!(w, vec!["tired".to_string()]);
        let strong = score(&t(&[("tired", 0.9)]), &w);
        let weak = score(&t(&[("tired", 0.4)]), &w);
        let part = score(&t(&[("retired man", 0.9)]), &w);
        assert!(strong > weak && weak > 0.0 && strong > part);
        assert_eq!(score(&t(&[("happy", 1.0)]), &w), 0.0);
    }

    #[test]
    fn the_key_is_the_same_for_two_uploads_of_one_picture() {
        let a = json!({ "url": "mxc://s/one", "info": { "size": 10, "w": 5, "h": 6 } });
        let b = json!({ "url": "mxc://s/two", "info": { "size": 10, "w": 5, "h": 6 } });
        assert_eq!(key_of(&a), key_of(&b));
        assert_eq!(key_of(&json!({ "url": "mxc://s/one" })), Some("s~one".to_string()));
    }
}
