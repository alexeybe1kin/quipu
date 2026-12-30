//! The words of a voice message or audio file. The recording is heard in pieces (audio_pieces.rs) and every open
//! app gets the text so far as `transcript` events; the finished text is kept, so it is written out once.
//! New recordings are written out as they arrive (listen.rs); the route here is for the others.

use crate::api::{Res, bad, internal};
use crate::audio_pieces::Pieces;
use crate::model::Event;
use crate::speech::{Heard, MAX_AUDIO, engine_err, lang_ok, transcribe};
use crate::App;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};

pub(crate) fn cache_key(mid: &str) -> String { format!("stt:{mid}") }

/// `as`: the owner says which language it is, so it is heard again in that one. (Older apps send `lang`, a guess
/// from the chat's texts; forcing that made an English recording in a Russian chat come out wrong, so it is ignored.)
#[derive(Deserialize)]
struct Ask { r#as: Option<String> }

/// One lock for each message being written out: a second request waits and then finds the finished text.
type Busy = Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>;
static BUSY: LazyLock<Busy> = LazyLock::new(Busy::default);

fn kept(app: &App, mid: &str, lang: Option<&str>) -> Res<Option<Heard>> {
    let had = app.store().get(&cache_key(mid)).map_err(internal)?.and_then(|s| serde_json::from_str::<Heard>(&s).ok());
    Ok(had.filter(|h| lang.is_none_or(|l| l == h.lang)))
}

async fn transcript(State(app): State<Arc<App>>, Path((id, mid)): Path<(String, String)>, Query(q): Query<Ask>) -> Res<Json<Heard>> {
    if q.r#as.as_deref().is_some_and(|l| !lang_ok(l)) { return Err(bad("Unknown language")) }
    let _first = crate::listen::wanted(&mid);
    // On its own task: closing the chat or the app does not throw away what was heard.
    tokio::spawn(hear(app, id, mid, q.r#as, false)).await.map_err(internal)?.map(Json)
}

/// The words of a message, from the store or by listening. `quiet`: nobody asked yet (listen.rs).
pub(crate) async fn hear(app: Arc<App>, id: String, mid: String, lang: Option<String>, quiet: bool) -> Res<Heard> {
    let lock = BUSY.lock().unwrap_or_else(PoisonError::into_inner).entry(mid.clone()).or_default().clone();
    let res = { let _turn = lock.lock().await; write_out(&app, &id, &mid, lang.as_deref(), quiet).await };
    let mut busy = BUSY.lock().unwrap_or_else(PoisonError::into_inner);
    if Arc::strong_count(&lock) <= 2 { busy.remove(&mid); } // the map's and ours: nobody waits
    res
}

async fn write_out(app: &App, id: &str, mid: &str, lang: Option<&str>, quiet: bool) -> Res<Heard> {
    let (audio, mime) = {
        let found = app.store().current_content(mid).map_err(internal)?;
        let Some((room, content)) = found else { return Err((StatusCode::NOT_FOUND, "No such message".into())) };
        let rooms = app.store().family(id, false).map_err(internal)?;
        if !rooms.iter().any(|(r, _)| *r == room) { return Err((StatusCode::NOT_FOUND, "No such message".into())) }
        if let Some(h) = kept(app, mid, lang)? { return Ok(h) }
        let Some((server, media)) = content["url"].as_str().and_then(|u| u.strip_prefix("mxc://")).and_then(|u| u.split_once('/')) else {
            return Err(bad("That message has no sound"))
        };
        let mime = content["info"]["mimetype"].as_str().unwrap_or("audio/ogg").to_string();
        if !(mime.starts_with("audio/") || mime.starts_with("video/")) { return Err(bad("That message has no sound")) }
        if content["info"]["size"].as_u64().is_some_and(|s| s as usize > MAX_AUDIO) { return Err(bad("That recording is too long")) }
        let res = app.mx.media(server, media, None, None).await.map_err(|e| engine_err(format!("Couldn't load the recording ({e})")))?;
        if !res.status().is_success() { return Err(engine_err("Couldn't load the recording".into())) }
        (res.bytes().await.map_err(|e| engine_err(format!("Couldn't load the recording ({})", e.without_url())))?, mime)
    };
    let tell = |h: &Heard, done: bool| app.emit(Event::Transcript { chat_id: id.into(), message_id: mid.into(), text: h.text.clone(), lang: h.lang.clone(), done });
    let mut parts: Vec<Heard> = Vec::new();
    let mut read = false;
    if let Some(mut pieces) = Pieces::open(&audio).await {
        while let Some(wav) = pieces.next().await {
            if quiet { crate::listen::give_way(mid).await }
            // The small model's guess is shown at once; the big one replaces it a moment later.
            let draft = |h: &Heard| tell(&joined(parts.iter().chain([h])), false);
            let h = transcribe(app, &wav, "audio/wav", lang, Some(&draft)).await?;
            parts.push(h);
            tell(&joined(&parts), false);
        }
        read = pieces.read;
    }
    // No ffmpeg, or a format it does not read: the engine gets the recording as it is.
    if !read { parts.push(transcribe(app, &audio, &mime, lang, None).await?) }
    let mut heard = joined(&parts);
    if let Some(l) = lang { heard.lang = l.into() }
    // Kept even without words (music, silence), so nobody listens to it again.
    app.store().set(&cache_key(mid), &serde_json::to_string(&heard).map_err(internal)?).map_err(internal)?;
    tell(&heard, true);
    Ok(heard)
}

/// The pieces as one text; its language is the one most of it is in.
fn joined<'a>(parts: impl IntoIterator<Item = &'a Heard>) -> Heard {
    let mut text = String::new();
    let mut langs: Vec<(&str, usize)> = Vec::new();
    for p in parts.into_iter().filter(|p| !p.text.is_empty()) {
        if !text.is_empty() { text.push(' ') }
        text.push_str(&p.text);
        let n = p.text.chars().count();
        match langs.iter_mut().find(|(l, _)| *l == p.lang) { Some(l) => l.1 += n, None => langs.push((&p.lang, n)) }
    }
    let lang = langs.iter().rev().max_by_key(|l| l.1).map(|l| l.0.to_string()).unwrap_or_default();
    Heard { text, lang }
}

pub fn routes() -> Router<Arc<App>> { Router::new().route("/v1/chats/{id}/messages/{mid}/transcript", post(transcript)) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_join_into_one_text() {
        let h = |t: &str, l: &str| Heard { text: t.into(), lang: l.into() };
        assert_eq!(joined(&[h("Привет.", "ru"), h("", "en"), h("See you tomorrow at the gym.", "en")]), h("Привет. See you tomorrow at the gym.", "en"));
        assert_eq!(joined(&[]), h("", ""));
    }
}
