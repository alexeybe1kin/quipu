//! GIFs and stickers from GIPHY: search and trending (needs `GIPHY_KEY`), the owner's favourites, and sending
//! one into a chat. The media itself comes from GIPHY's CDN by id, which needs no key. Apps with stickers
//! (WhatsApp, Telegram) get a moving sticker: ffmpeg makes the square animated WebP WhatsApp wants (the bridge
//! flattens any other sticker to its first frame). Every other app gets the GIF as a looping, silent video.

use crate::App;
use crate::api::{Res, bad, internal};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const API: &str = "https://api.giphy.com/v1";
const CDN: &str = "https://media.giphy.com/media";
const PAGE: u32 = 24;
const MAX_QUERY: usize = 50;
const MAX_OFFSET: u32 = 4_999; // GIPHY's own limit
const MAX_FAVS: usize = 200;
const FAVS_KEY: &str = "gif_favs";
/// Biggest GIF or video fetched from GIPHY.
const MAX_MEDIA: usize = 15 * 1024 * 1024;
/// WhatsApp's limits for an animated sticker: 512×512, at most 500 KB.
const STICKER_SIDE: u32 = 512;
const STICKER_MAX: usize = 500 * 1024;
/// Apps where a GIF goes out as a sticker.
const STICKER_APPS: &[&str] = &["wa", "tg"];
const FETCH_LIMIT: Duration = Duration::from_secs(30);
const CONVERT_LIMIT: Duration = Duration::from_secs(60);
/// Tried in order until the sticker is small enough: frames per second, WebP quality, longest seconds.
const TRIES: [(u32, u32, u32); 4] = [(15, 60, 8), (12, 45, 6), (10, 30, 5), (8, 20, 4)];

/// One GIF or sticker: the app builds its preview from the id (GIPHY's CDN).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Gif {
    pub id: String,
    #[serde(default)]
    pub title: String,
    pub w: u32,
    pub h: u32,
    /// From GIPHY's sticker library (transparent background).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sticker: bool,
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/gifs", get(search))
        .route("/v1/gifs/favorites", get(favorites).post(add_favorite))
        .route("/v1/gifs/favorites/{gif}", axum::routing::delete(remove_favorite))
        .route("/v1/chats/{id}/gif", post(send))
}

fn valid_id(id: &str) -> bool { !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric()) }

fn key(app: &App) -> Option<String> { crate::keys::lookup(app, "giphy") }

fn http(limit: Duration) -> Result<reqwest::Client, (StatusCode, String)> {
    reqwest::Client::builder().timeout(limit).build().map_err(internal)
}

fn giphy_down<E: std::fmt::Display>(e: E) -> (StatusCode, String) {
    tracing::warn!("giphy: {e}");
    (StatusCode::BAD_GATEWAY, "GIPHY isn't answering. Try again in a moment".into())
}

/* ---------- Search ---------- */

#[derive(Deserialize)]
struct SearchQuery { #[serde(default)] q: String, #[serde(default)] stickers: bool, #[serde(default)] offset: u32 }

/// `GET /v1/gifs?q=&stickers=&offset=`: GIPHY results, or what is trending when `q` is empty.
async fn search(State(app): State<Arc<App>>, Query(p): Query<SearchQuery>) -> Res<Json<Vec<Gif>>> {
    let key = key(&app).ok_or((StatusCode::SERVICE_UNAVAILABLE, "GIF search needs a GIPHY key (Settings > Keys)".to_string()))?;
    let q = p.q.trim();
    if q.chars().count() > MAX_QUERY { return Err(bad("Search for something shorter")) }
    let kind = if p.stickers { "stickers" } else { "gifs" };
    let (path, mut params) = if q.is_empty() { ("trending", vec![]) } else { ("search", vec![("q", q.to_string())]) };
    params.extend([("api_key", key), ("limit", PAGE.to_string()), ("offset", p.offset.min(MAX_OFFSET).to_string()),
        ("rating", "pg-13".into()), ("bundle", "messaging_non_clips".into())]);
    let res = http(FETCH_LIMIT)?.get(format!("{API}/{kind}/{path}")).query(&params).send().await.map_err(giphy_down)?;
    if !res.status().is_success() {
        return Err(if res.status() == reqwest::StatusCode::UNAUTHORIZED || res.status() == reqwest::StatusCode::FORBIDDEN {
            (StatusCode::SERVICE_UNAVAILABLE, "GIPHY refused the key in GIPHY_KEY".into())
        } else { giphy_down(res.status()) });
    }
    let body: Value = res.json().await.map_err(giphy_down)?;
    Ok(Json(parse_results(&body, p.stickers)))
}

/// GIPHY's `data` list as Quipu's GIFs (size from the 200 px wide rendition the app shows).
fn parse_results(body: &Value, sticker: bool) -> Vec<Gif> {
    let num = |v: &Value| v.as_str().and_then(|s| s.parse().ok()).or_else(|| v.as_u64().map(|n| n as u32)).unwrap_or(0);
    body["data"].as_array().into_iter().flatten().filter_map(|g| {
        let id = g["id"].as_str().filter(|id| valid_id(id))?;
        let size = &g["images"]["fixed_width"];
        Some(Gif { id: id.into(), title: g["title"].as_str().unwrap_or("").chars().take(100).collect(), w: num(&size["width"]), h: num(&size["height"]), sticker })
    }).collect()
}

/* ---------- Favourites (kept on the server, so every device has them) ---------- */

fn load_favs(app: &App) -> Res<Vec<Gif>> {
    Ok(app.store().get(FAVS_KEY).map_err(internal)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

fn save_favs(app: &App, favs: &[Gif]) -> Res<()> {
    app.store().set(FAVS_KEY, &serde_json::to_string(favs).map_err(internal)?).map_err(internal)
}

async fn favorites(State(app): State<Arc<App>>) -> Res<Json<Vec<Gif>>> { load_favs(&app).map(Json) }

/// Adds a favourite at the front (moving it there when it is already saved).
async fn add_favorite(State(app): State<Arc<App>>, Json(g): Json<Gif>) -> Res<Json<Vec<Gif>>> {
    if !valid_id(&g.id) { return Err(bad("Unknown GIF")) }
    let g = Gif { title: g.title.chars().take(100).collect(), w: g.w.min(4096), h: g.h.min(4096), ..g };
    let mut favs = load_favs(&app)?;
    favs.retain(|f| f.id != g.id);
    if favs.len() >= MAX_FAVS { return Err(bad("You have 200 favourites. Remove one first")) }
    favs.insert(0, g);
    save_favs(&app, &favs)?;
    Ok(Json(favs))
}

async fn remove_favorite(State(app): State<Arc<App>>, Path(gif): Path<String>) -> Res<Json<Vec<Gif>>> {
    let mut favs = load_favs(&app)?;
    favs.retain(|f| f.id != gif);
    save_favs(&app, &favs)?;
    Ok(Json(favs))
}

/* ---------- Sending ---------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendBody { id: String, #[serde(default)] title: String, reply_to: Option<String> }

/// `POST /v1/chats/{id}/gif {id, title, replyTo?}`: a sticker where the app has stickers, else a looping video.
async fn send(State(app): State<Arc<App>>, Path(room): Path<String>, Json(b): Json<SendBody>) -> Res<Json<crate::model::Message>> {
    if !valid_id(&b.id) { return Err(bad("Unknown GIF")) }
    if !app.store().has_room(&room).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    let pf = app.store().room_pf(&room).map_err(internal)?.ok_or((StatusCode::NOT_FOUND, "No such chat".to_string()))?;
    let title: String = b.title.trim().chars().take(100).collect();
    let (kind, content) = if STICKER_APPS.contains(&pf.as_str()) {
        let gif = fetch(&format!("{CDN}/{}/giphy.gif", b.id)).await?;
        let webp = to_sticker(&gif).await?;
        let size = webp.len();
        let url = app.mx.upload(webp, "image/webp", "sticker.webp").await.map_err(giphy_down)?;
        ("m.sticker", json!({ "body": if title.is_empty() { "Sticker" } else { &title }, "url": url,
            "info": { "mimetype": "image/webp", "w": STICKER_SIDE, "h": STICKER_SIDE, "size": size } }))
    } else {
        let mp4 = fetch(&format!("{CDN}/{}/giphy.mp4", b.id)).await?;
        let size = mp4.len();
        let url = app.mx.upload(mp4, "video/mp4", "gif.mp4").await.map_err(giphy_down)?;
        ("m.room.message", json!({ "msgtype": "m.video", "body": if title.is_empty() { "GIF" } else { &title }, "url": url,
            "info": { "mimetype": "video/mp4", "size": size, "fi.mau.gif": true, "fi.mau.loop": true,
                "fi.mau.autoplay": true, "fi.mau.hide_controls": true, "fi.mau.no_audio": true } }))
    };
    let content = crate::matrix::answering(content, b.reply_to.as_deref());
    let event = app.mx.send(&room, kind, &content).await.map_err(giphy_down)?;
    let mut stored = content;
    if kind == "m.sticker" { stored["_t"] = json!("m.sticker") } // how stored events remember they are stickers
    Ok(Json(app.record_sent(&room, &event, &stored)?))
}

/// Downloads one file from GIPHY's CDN (a missing id answers 404 with a placeholder, so the status counts).
async fn fetch(url: &str) -> Res<Vec<u8>> {
    let mut res = http(FETCH_LIMIT)?.get(url).send().await.map_err(giphy_down)?;
    if res.status() == reqwest::StatusCode::NOT_FOUND { return Err((StatusCode::NOT_FOUND, "That GIF is gone from GIPHY".into())) }
    if !res.status().is_success() { return Err(giphy_down(res.status())) }
    let mut out = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(giphy_down)? {
        out.extend_from_slice(&chunk);
        if out.len() > MAX_MEDIA { return Err(bad("That GIF is too big to send")) }
    }
    Ok(out)
}

fn ffmpeg() -> String { std::env::var("QUIPU_FFMPEG").ok().filter(|f| !f.is_empty()).unwrap_or_else(|| "ffmpeg".into()) }

/// A GIF as WhatsApp's animated sticker: 512×512 (fitted, transparent edges), looping, at most 500 KB.
async fn to_sticker(gif: &[u8]) -> Res<Vec<u8>> {
    for (fps, quality, secs) in TRIES {
        let out = run_ffmpeg(gif, &sticker_args(fps, quality, secs)).await?;
        if out.len() <= STICKER_MAX { return Ok(out) }
    }
    Err(bad("That GIF is too long or detailed for a sticker. Try a shorter one"))
}

fn sticker_args(fps: u32, quality: u32, secs: u32) -> Vec<String> {
    let s = STICKER_SIDE;
    let filter = format!("fps={fps},scale={s}:{s}:force_original_aspect_ratio=decrease:flags=lanczos,\
        format=rgba,pad={s}:{s}:(ow-iw)/2:(oh-ih)/2:color=0x00000000");
    ["-hide_banner", "-loglevel", "error", "-f", "gif", "-i", "pipe:0", "-t", &secs.to_string(), "-vf", &filter,
        "-c:v", "libwebp_anim", "-lossless", "0", "-quality", &quality.to_string(), "-compression_level", "3", // 6 is 30× slower for 3% less
        "-loop", "0", "-an", "-f", "webp", "pipe:1"].iter().map(|a| a.to_string()).collect()
}

async fn run_ffmpeg(input: &[u8], args: &[String]) -> Res<Vec<u8>> {
    let mut child = tokio::process::Command::new(ffmpeg()).args(args).kill_on_drop(true)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()
        .map_err(|e| { tracing::error!("ffmpeg: {e}"); internal("ffmpeg is missing on the server (QUIPU_FFMPEG)") })?;
    let (mut stdin, mut stdout, mut stderr) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let data = input.to_vec();
    // Feed and read at once: ffmpeg blocks when either pipe is full.
    let writer = tokio::spawn(async move { if let Some(w) = stdin.as_mut() { let _ = w.write_all(&data).await; } drop(stdin) });
    let work = async {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        if let Some(o) = stdout.as_mut() { o.read_to_end(&mut out).await.map_err(internal)?; }
        if let Some(e) = stderr.as_mut() { let _ = e.read_to_end(&mut err).await; }
        let status = child.wait().await.map_err(internal)?;
        Ok::<_, (StatusCode, String)>((status, out, err))
    };
    let (status, out, err) = tokio::time::timeout(CONVERT_LIMIT, work).await
        .map_err(|_| bad("Making the sticker took too long. Try a shorter GIF"))??;
    let _ = writer.await;
    if !status.success() || out.is_empty() {
        tracing::warn!("ffmpeg failed: {}", String::from_utf8_lossy(&err));
        return Err(bad("Couldn't turn that GIF into a sticker"));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_giphy_results() {
        let body = json!({ "data": [
            { "id": "abc123", "title": "Yes GIF", "images": { "fixed_width": { "width": "200", "height": "150" } } },
            { "id": "../bad", "title": "x", "images": {} },
        ] });
        assert_eq!(parse_results(&body, true), vec![Gif { id: "abc123".into(), title: "Yes GIF".into(), w: 200, h: 150, sticker: true }]);
        assert!(parse_results(&json!({}), false).is_empty());
    }

    #[test]
    fn ids_are_plain() {
        assert!(valid_id("3o7aD2saalBwwftBIY"));
        assert!(!valid_id("") && !valid_id("a/b") && !valid_id("a?b=1") && !valid_id(&"a".repeat(41)));
    }

    #[test]
    fn sticker_is_square_and_looping() {
        let a = sticker_args(15, 60, 8).join(" ");
        assert!(a.contains("pad=512:512") && a.contains("-loop 0") && a.contains("libwebp_anim") && a.contains("-t 8"));
    }

    /// Converts a real GIF when ffmpeg is installed (skipped otherwise).
    #[tokio::test]
    async fn makes_a_small_animated_sticker() {
        if std::process::Command::new(ffmpeg()).arg("-version").output().is_err() { return }
        let gif = std::process::Command::new(ffmpeg()).args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
            "testsrc=size=320x180:rate=10:duration=2", "-f", "gif", "pipe:1"]).output().unwrap().stdout;
        let webp = to_sticker(&gif).await.unwrap();
        assert!(webp.len() <= STICKER_MAX && &webp[..4] == b"RIFF" && &webp[8..12] == b"WEBP");
        assert!(webp.windows(4).any(|w| w == b"ANIM"), "the sticker moves");
    }
}
