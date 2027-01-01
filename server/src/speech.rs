//! Speech to text: the engine and its settings, and dictation (the owner talks, clean text comes back).
//! The text of a voice message is in transcript.rs.
//! The engine is either the one running next to this server (deploy/compose.yml; audio never leaves the
//! machine) or any service with an OpenAI-style `/audio/transcriptions` and the owner's key.

use crate::api::{Res, bad, internal};
use crate::{App, ai_model, emergency};
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;

const CONF_KEY: &str = "speech_conf";
/// Hosted speech services refuse more than about 25 MB.
pub(crate) const MAX_AUDIO: usize = 24 * 1024 * 1024;
const LIMIT: Duration = Duration::from_secs(300);
/// On this machine: a model tuned for Hebrew (it cannot tell languages apart) and one for everything else.
const HE_MODEL: &str = "ivrit-ai/whisper-large-v3-turbo-ct2";
const ANY_MODEL: &str = "deepdml/faster-whisper-large-v3-turbo-ct2";
/// A small model listens first, only to tell the language: the big ones take the whole time twice when they have to
/// work it out themselves. It is believed for the languages it tells apart well; for others the big one decides.
const QUICK_MODEL: &str = "Systran/faster-whisper-small";
const QUICK_LANGS: [&str; 3] = ["he", "ru", "en"];
const CLOUD_URL: &str = "https://api.groq.com/openai/v1";
const CLOUD_MODEL: &str = "whisper-large-v3-turbo";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Conf { pub cloud: bool, pub url: String, pub model: String, pub key: String }

impl Default for Conf {
    fn default() -> Self { Self { cloud: false, url: CLOUD_URL.into(), model: CLOUD_MODEL.into(), key: String::new() } }
}

/// Where the engine on this machine listens; None when the server was set up without one.
fn local_url() -> Option<String> {
    std::env::var("QUIPU_SPEECH_URL").ok().map(|u| u.trim_end_matches('/').to_string()).filter(|u| !u.is_empty())
}

fn load(app: &App) -> Conf {
    app.store().get(CONF_KEY).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// Whether the audio goes to a service outside this server.
pub(crate) fn cloud(app: &App) -> bool { load(app).cloud }

/// Asks the engine on this machine to download the models it does not have yet; those it has are left alone.
pub(crate) async fn fetch_models() {
    let Some(url) = local_url() else { return };
    let Ok(http) = reqwest::Client::builder().timeout(Duration::from_secs(3600)).build() else { return };
    for model in [QUICK_MODEL, ANY_MODEL, HE_MODEL] {
        for wait in [15, 60, 300, 900] {
            match http.post(format!("{url}/models/{model}")).send().await {
                Ok(r) if r.status().is_success() => break,
                Ok(r) => tracing::warn!("speech model {model}: {}", r.status()),
                Err(e) => tracing::warn!("speech model {model}: {}", e.without_url()),
            }
            tokio::time::sleep(Duration::from_secs(wait)).await; // the engine may still be starting
        }
    }
    crate::listen::wake();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View { cloud: bool, url: String, model: String, has_key: bool, on_server: bool, ready: bool }

fn view(c: &Conf) -> View {
    let on_server = local_url().is_some();
    View { cloud: c.cloud, url: c.url.clone(), model: c.model.clone(), has_key: !c.key.is_empty(), on_server,
        ready: if c.cloud { !c.key.is_empty() } else { on_server } }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Patch { cloud: Option<bool>, url: Option<String>, model: Option<String>, key: Option<String>, remove_key: Option<bool> }

/// The next settings. A key never travels to another address: changing the address drops it.
fn apply(old: &Conf, p: Patch) -> Result<Conf, &'static str> {
    let mut c = old.clone();
    if let Some(cloud) = p.cloud { c.cloud = cloud }
    if let Some(url) = p.url {
        let url = url.trim().trim_end_matches('/').to_string();
        if !(url.starts_with("https://") || url.starts_with("http://")) || url.len() > 200 { return Err("The address starts with https://") }
        if url != c.url { c.key.clear() }
        c.url = url;
    }
    if let Some(model) = p.model {
        let model = model.trim().to_string();
        if model.is_empty() || model.len() > 100 { return Err("Name the speech model") }
        c.model = model;
    }
    if p.remove_key == Some(true) { c.key.clear() }
    if let Some(key) = p.key {
        let key = key.trim().to_string();
        if key.is_empty() || key.len() > 400 { return Err("That key is empty or too long") }
        c.key = key;
    }
    Ok(c)
}

async fn get_conf(State(app): State<Arc<App>>) -> Json<View> { Json(view(&load(&app))) }

async fn put_conf(State(app): State<Arc<App>>, Json(p): Json<Patch>) -> Res<Json<View>> {
    let next = apply(&load(&app), p).map_err(bad)?;
    app.store().set(CONF_KEY, &serde_json::to_string(&next).map_err(internal)?).map_err(internal)?;
    crate::listen::wake();
    Ok(Json(view(&next)))
}

/* ---------- Audio to text ---------- */

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Heard { pub text: String, pub lang: String }

/// A file name the engine can tell the format from.
fn file_name(mime: &str) -> &'static str {
    let m = mime.split(';').next().unwrap_or_default().trim().to_ascii_lowercase();
    match m.as_str() {
        "audio/webm" | "video/webm" => "audio.webm",
        "audio/mp4" | "audio/m4a" | "audio/x-m4a" | "audio/aac" | "video/mp4" => "audio.m4a",
        "audio/mpeg" | "audio/mp3" => "audio.mp3",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "audio.wav",
        "audio/flac" => "audio.flac",
        _ => "audio.ogg", // voice notes from the bridges are ogg/opus
    }
}

/// A multipart/form-data body: text fields, then the audio file. Returns (content type, body).
fn form(fields: &[(&str, &str)], audio: &[u8], mime: &str) -> (String, Vec<u8>) {
    let boundary = format!("quipu-{:x}", crate::when::now_ms());
    let mut body = Vec::with_capacity(audio.len() + 1024);
    for (k, v) in fields {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n").as_bytes());
    }
    let kind = mime.split(';').next().unwrap_or("application/octet-stream").trim();
    body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\nContent-Type: {kind}\r\n\r\n", file_name(mime)).as_bytes());
    body.extend_from_slice(audio);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

/// Engines name the language "he" or "hebrew"; the apps use two-letter codes. Short Hebrew is sometimes taken for Yiddish.
fn code(lang: &str) -> String {
    let l = lang.trim().to_ascii_lowercase();
    match l.as_str() {
        "hebrew" | "yiddish" | "yi" | "iw" => "he", "english" => "en", "russian" => "ru", "arabic" => "ar", "spanish" => "es", "french" => "fr",
        "german" => "de", "ukrainian" => "uk", "italian" => "it", "portuguese" => "pt", "turkish" => "tr",
        other => other,
    }.to_string()
}

pub(crate) fn lang_ok(l: &str) -> bool { (2..=3).contains(&l.len()) && l.bytes().all(|b| b.is_ascii_lowercase()) }

pub(crate) fn engine_err(what: String) -> (StatusCode, String) { tracing::warn!("speech: {what}"); (StatusCode::BAD_GATEWAY, what) }

async fn hear(http: &reqwest::Client, url: &str, key: &str, model: &str, lang: Option<&str>, audio: &[u8], mime: &str) -> Res<Heard> {
    let mut fields = vec![("model", model), ("response_format", "verbose_json")];
    if let Some(l) = lang { fields.push(("language", l)) }
    let (kind, body) = form(&fields, audio, mime);
    let mut req = http.post(format!("{url}/audio/transcriptions")).header(header::CONTENT_TYPE, kind).body(body);
    if !key.is_empty() { req = req.bearer_auth(key) }
    let res = req.send().await.map_err(|e| engine_err(format!("The speech engine did not answer ({})", e.without_url())))?;
    let status = res.status();
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if status == StatusCode::NOT_FOUND && key.is_empty() { return Err(engine_err("The speech model is still being downloaded. Try again in a few minutes".into())) }
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN { return Err(engine_err("The speech service refused the key. Check it in Settings".into())) }
    if !status.is_success() { return Err(engine_err(format!("The speech engine answered {status}"))) }
    let text = v["text"].as_str().unwrap_or_default().trim().to_string();
    let heard = v["language"].as_str().map(code).or_else(|| lang.map(str::to_string)).unwrap_or_default();
    Ok(Heard { text, lang: heard })
}

/// The words in a piece of audio. `lang` is a hint ("he", "en"); without one the engine works it out.
/// `draft` gets the first guess when a better model is about to listen again.
pub async fn transcribe(app: &App, audio: &[u8], mime: &str, lang: Option<&str>, draft: Option<&(dyn Fn(&Heard) + Sync)>) -> Res<Heard> {
    if audio.is_empty() { return Err(bad("No sound was recorded")) }
    if audio.len() > MAX_AUDIO { return Err(bad("That recording is too long")) }
    let conf = load(app);
    let lang = lang.filter(|l| lang_ok(l));
    let http = reqwest::Client::builder().timeout(LIMIT).build().map_err(internal)?;
    if conf.cloud {
        if conf.key.is_empty() { return Err((StatusCode::CONFLICT, "Add your speech service key in Settings".into())) }
        return hear(&http, &conf.url, &conf.key, &conf.model, lang, audio, mime).await;
    }
    let Some(url) = local_url() else { return Err((StatusCode::CONFLICT, "Set up speech in Settings".into())) };
    if lang == Some("he") { return hear(&http, &url, "", HE_MODEL, lang, audio, mime).await }
    if lang.is_none() {
        // Not downloaded yet, or it failed: the slower way below still works.
        if let Ok(quick) = hear(&http, &url, "", QUICK_MODEL, None, audio, mime).await {
            if quick.text.is_empty() { return Ok(quick) }
            if QUICK_LANGS.contains(&quick.lang.as_str()) {
                if let Some(f) = draft { f(&quick) }
                let model = if quick.lang == "he" { HE_MODEL } else { ANY_MODEL };
                return hear(&http, &url, "", model, Some(&quick.lang), audio, mime).await;
            }
        }
    }
    let first = hear(&http, &url, "", ANY_MODEL, lang, audio, mime).await?;
    // Hebrew nobody announced: the Hebrew model hears it better, so it gets the last word.
    if lang.is_none() && first.lang == "he" {
        if let Some(f) = draft { f(&first) }
        return hear(&http, &url, "", HE_MODEL, Some("he"), audio, mime).await.or(Ok(first))
    }
    Ok(first)
}

/* ---------- Dictation ---------- */

const TIDY: &str = "You clean up dictated speech that a speech-to-text engine wrote down. Remove filler sounds and words \
that carry no meaning (um, uh, hmm, er, like, you know; in Hebrew: אה, אמ, אממ, כאילו; in Russian: э-э, м-м, ну, типа), \
false starts and words repeated by accident. Fix punctuation and capital letters. Keep the language, the wording and \
the meaning exactly as spoken: do not translate, do not rephrase, do not add or answer anything. \
Reply with JSON only: {\"text\": \"the cleaned text\"}";

/// The cleaned text, or None when the model is not set up or its answer cannot be trusted.
async fn tidy(app: &App, raw: &str) -> Option<String> {
    let conf = ai_model::load(app);
    if !conf.ready() { return None }
    let reply = emergency::ask_model(&conf, TIDY, raw).await.map_err(|e| tracing::warn!("dictation tidy: {e}")).ok()?;
    let v: Value = serde_json::from_str(emergency::first_object(&reply)?).ok()?;
    let text = v["text"].as_str()?.trim().to_string();
    plausible(raw, &text).then_some(text)
}

/// A cleaned text only ever gets shorter, and never vanishes.
fn plausible(raw: &str, tidy: &str) -> bool {
    let (r, t) = (raw.chars().count(), tidy.chars().count());
    t > 0 && t <= r + r / 10 + 8 && t * 3 >= r
}

#[derive(Deserialize)]
struct Ask { lang: Option<String> }

#[derive(Serialize)]
struct Dictated { text: String, raw: String, tidied: bool, lang: String }

fn mime_of(h: &HeaderMap) -> String { h.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("audio/webm").to_string() }

async fn dictate(State(app): State<Arc<App>>, Query(q): Query<Ask>, headers: HeaderMap, body: Bytes) -> Res<Json<Dictated>> {
    let _first = crate::listen::wanted("dictation");
    let heard = transcribe(&app, &body, &mime_of(&headers), q.lang.as_deref(), None).await?;
    if heard.text.is_empty() { return Err((StatusCode::UNPROCESSABLE_ENTITY, "I heard no words. Try again a bit closer to the microphone".into())) }
    let tidy = tidy(&app, &heard.text).await;
    Ok(Json(Dictated { tidied: tidy.is_some(), text: tidy.unwrap_or_else(|| heard.text.clone()), raw: heard.text, lang: heard.lang }))
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/speech/config", get(get_conf).put(put_conf))
        .route("/v1/speech/dictate", post(dictate).layer(DefaultBodyLimit::max(MAX_AUDIO + 1024)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_never_follows_a_new_address() {
        let old = Conf { cloud: true, key: "k".into(), ..Conf::default() };
        let same = apply(&old, Patch { url: Some(format!("{CLOUD_URL}/")), ..Patch::default() }).unwrap();
        assert_eq!(same.key, "k", "the same address, written with a slash");
        let moved = apply(&old, Patch { url: Some("https://other.example/v1".into()), ..Patch::default() }).unwrap();
        assert_eq!(moved.key, "");
        let both = apply(&old, Patch { url: Some("https://other.example/v1".into()), key: Some(" n ".into()), ..Patch::default() }).unwrap();
        assert_eq!(both.key, "n");
        assert!(apply(&old, Patch { url: Some("ftp://x".into()), ..Patch::default() }).is_err());
        assert_eq!(apply(&old, Patch { remove_key: Some(true), ..Patch::default() }).unwrap().key, "");
    }

    #[test]
    fn the_form_carries_fields_and_the_file() {
        let (kind, body) = form(&[("model", "m"), ("language", "he")], b"OggS", "audio/ogg; codecs=opus");
        let boundary = kind.strip_prefix("multipart/form-data; boundary=").unwrap();
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"model\"\r\n\r\nm\r\n") && text.contains("name=\"language\"\r\n\r\nhe\r\n"));
        assert!(text.contains("filename=\"audio.ogg\"\r\nContent-Type: audio/ogg\r\n\r\nOggS\r\n"));
        assert!(text.ends_with(&format!("--{boundary}--\r\n")));
    }

    #[test]
    fn names_files_and_languages() {
        assert_eq!(file_name("audio/webm;codecs=opus"), "audio.webm");
        assert_eq!(file_name("audio/mp4"), "audio.m4a");
        assert_eq!(file_name("application/octet-stream"), "audio.ogg");
        assert_eq!(code("Hebrew"), "he");
        assert_eq!(code("ru"), "ru");
        assert_eq!(code("yiddish"), "he");
        assert!(lang_ok("he") && !lang_ok("h") && !lang_ok("he-IL") && !lang_ok("HE"));
    }

    #[test]
    fn a_tidied_text_must_look_like_the_original() {
        let raw = "um so I think, uh, we should meet tomorrow you know";
        assert!(plausible(raw, "So I think we should meet tomorrow."));
        assert!(!plausible(raw, ""));
        assert!(!plausible(raw, "ok"), "most of it vanished");
        assert!(!plausible(raw, &raw.repeat(2)), "it grew");
    }
}
