//! Clips: a TikTok or Instagram video someone sent, fetched by the server with yt-dlp when the owner
//! taps play (never for every link in history, and never a feed). The app gets the video as a signed
//! path, plus the caption, author, likes and the top comments. Only post and reel links on those two
//! sites are accepted, one fetch runs at a time, and videos over 100 MB are refused.

use crate::App;
use crate::api::{Res, bad};
use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{path::PathBuf, process::Stdio, sync::Arc, time::Duration};
use tokio::process::Command;
use tower::ServiceExt;
use tower_http::services::ServeFile;

/// How long one yt-dlp run may take (download and comments) before it is stopped.
const FETCH_LIMIT: Duration = Duration::from_secs(180);
const MAX_COMMENTS: usize = 30;

pub struct Clips {
    dir: PathBuf,
    cmd: Vec<String>,
    cookies: Option<String>,
    one: tokio::sync::Mutex<()>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub url: String,
    /// Signed path of the video; filled in when answering, never stored.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub video: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub likes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub views: Option<u64>,
    #[serde(default)]
    pub comments: Vec<ClipComment>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ClipComment {
    pub who: String,
    pub t: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub likes: Option<u64>,
}

/// A link Quipu may fetch, cleaned to `https://host/path` (no tracking query). None for anything else.
pub fn clip_url(raw: &str) -> Option<String> {
    let raw = raw.trim().trim_end_matches(['.', ',', ')', '!', '?']);
    let rest = raw.strip_prefix("https://")?;
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let host = host.to_ascii_lowercase();
    let path = path.split(['?', '#']).next().unwrap_or("");
    let seg: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let safe = |s: &&str| s.len() <= 64 && !s.starts_with('.') && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.@".contains(c));
    if seg.is_empty() || !seg.iter().all(safe) { return None }
    let ok = match host.as_str() {
        "www.instagram.com" | "instagram.com" => seg.len() == 2 && matches!(seg[0], "reel" | "reels" | "p" | "tv"),
        "www.tiktok.com" | "tiktok.com" | "m.tiktok.com" => seg.len() == 3 && seg[0].starts_with('@') && seg[1] == "video",
        "vm.tiktok.com" | "vt.tiktok.com" => seg.len() == 1,
        _ => false,
    };
    ok.then(|| format!("https://{host}/{}", seg.join("/")))
}

/// The first clip link in a message's text, if any.
pub fn first_clip(text: &str) -> Option<String> {
    text.split_whitespace().filter(|w| w.starts_with("https://")).find_map(clip_url)
}

fn key_of(url: &str) -> String {
    Sha256::digest(url.as_bytes())[..16].iter().map(|b| format!("{b:02x}")).collect()
}

fn is_key(k: &str) -> bool { k.len() == 32 && k.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) }

impl Clips {
    /// `cmd`: how to run yt-dlp, for example `yt-dlp` or `python -m yt_dlp`.
    pub fn new(dir: PathBuf, cmd: Vec<String>, cookies: Option<String>) -> Self {
        if let Err(e) = std::fs::create_dir_all(&dir) { tracing::warn!("clips folder {}: {e}", dir.display()) }
        Self { dir, cmd, cookies, one: tokio::sync::Mutex::new(()) }
    }

    fn file(&self, key: &str, ext: &str) -> PathBuf { self.dir.join(format!("{key}.{ext}")) }

    fn cached(&self, key: &str) -> Option<Clip> {
        if !self.file(key, "mp4").exists() { return None }
        serde_json::from_slice(&std::fs::read(self.file(key, "json")).ok()?).ok()
    }

    async fn download(&self, url: &str, key: &str) -> Result<Clip, String> {
        let (prog, pre) = self.cmd.split_first().ok_or("QUIPU_YTDLP is empty")?;
        let mut cmd = Command::new(prog);
        cmd.args(pre).args([
            "--no-playlist", "--no-progress", "--no-warnings", "--quiet", "--no-mtime", "--max-filesize", "100M",
            "-f", "b[ext=mp4]/bv*[ext=mp4]+ba[ext=m4a]/b", "-S", "vcodec:h264", "--merge-output-format", "mp4", // H.264 plays everywhere; HEVC often not
            "--write-info-json", "--write-comments", "--no-write-playlist-metafiles", "-o",
        ]).arg(self.dir.join(format!("{key}.%(ext)s")));
        if let Some(c) = &self.cookies { cmd.arg("--cookies").arg(c); }
        cmd.arg("--").arg(url).kill_on_drop(true).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        let child = cmd.spawn().map_err(|e| format!("could not start yt-dlp: {e}"))?;
        let out = tokio::time::timeout(FETCH_LIMIT, child.wait_with_output()).await
            .map_err(|_| "yt-dlp took too long".to_string())?.map_err(|e| e.to_string())?;
        let info_path = self.file(key, "info.json");
        let info = tokio::fs::read(&info_path).await;
        let _ = tokio::fs::remove_file(&info_path).await;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(err.lines().last().unwrap_or("yt-dlp failed").chars().take(300).collect());
        }
        if !self.file(key, "mp4").exists() { return Err("no video file (too big, or a photo post)".into()) }
        let info: Value = serde_json::from_slice(&info.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let clip = summarize(url, &info);
        tokio::fs::write(self.file(key, "json"), serde_json::to_vec(&clip).unwrap_or_default()).await.map_err(|e| e.to_string())?;
        Ok(clip)
    }
}

/// The parts of yt-dlp's info the app shows: caption, author, counts and the most liked top-level comments.
fn summarize(url: &str, i: &Value) -> Clip {
    let s = |k: &str| i[k].as_str().map(str::trim).filter(|v| !v.is_empty()).map(str::to_string);
    let mut comments: Vec<ClipComment> = i["comments"].as_array().into_iter().flatten()
        .filter(|c| c["parent"].as_str().is_none_or(|p| p == "root"))
        .filter_map(|c| {
            let t: String = c["text"].as_str()?.trim().chars().take(500).collect();
            (!t.is_empty()).then(|| ClipComment { who: c["author"].as_str().unwrap_or("").to_string(), t, likes: c["like_count"].as_u64() })
        })
        .collect();
    comments.sort_by_key(|c| std::cmp::Reverse(c.likes.unwrap_or(0)));
    comments.truncate(MAX_COMMENTS);
    Clip {
        url: url.to_string(),
        video: String::new(),
        text: s("description").or_else(|| s("title")).map(|t| t.chars().take(2000).collect()),
        author: s("channel").or_else(|| s("uploader")),
        likes: i["like_count"].as_u64(),
        comment_count: i["comment_count"].as_u64(),
        views: i["view_count"].as_u64(),
        comments,
    }
}

#[derive(Deserialize)]
struct ClipReq { url: String }

/// POST /v1/clips {url}: the clip, fetched first if this server has not got it yet.
async fn fetch(State(app): State<Arc<App>>, Json(r): Json<ClipReq>) -> Res<Json<Clip>> {
    let url = clip_url(&r.url).ok_or_else(|| bad("Only TikTok and Instagram video links can be opened here"))?;
    let key = key_of(&url);
    let c = &app.clips;
    let clip = match c.cached(&key) {
        Some(clip) => clip,
        None => {
            let _one = c.one.lock().await;
            match c.cached(&key) {
                Some(clip) => clip,
                None => c.download(&url, &key).await.map_err(|e| {
                    tracing::warn!("clip {key}: {e}");
                    (StatusCode::BAD_GATEWAY, "Couldn't get this video".to_string())
                })?,
            }
        }
    };
    Ok(Json(Clip { video: app.signer.clip_path(&key), ..clip }))
}

#[derive(Deserialize)]
struct Sig { s: String }

/// GET /v1/clips/{key}/video: checked by signature (a <video> cannot send the device token); supports seeking.
async fn video(State(app): State<Arc<App>>, Path(key): Path<String>, Query(q): Query<Sig>, req: Request) -> Response {
    if !is_key(&key) || !app.signer.clip_ok(&key, &q.s) { return (StatusCode::FORBIDDEN, "Bad video link").into_response() }
    let mut res = match ServeFile::new(app.clips.file(&key, "mp4")).oneshot(req).await {
        Ok(r) => r.map(Body::new),
        Err(e) => match e {},
    };
    let h = res.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=31536000, immutable"));
    h.insert("X-Content-Type-Options", HeaderValue::from_static("nosniff"));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
    res
}

/// Needs the device token.
pub fn owner_routes() -> Router<Arc<App>> { Router::new().route("/v1/clips", post(fetch)) }
/// Checked by signature instead.
pub fn public_routes() -> Router<Arc<App>> { Router::new().route("/v1/clips/{key}/video", get(video)) }

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn accepts_only_clip_links() {
        assert_eq!(clip_url("https://www.instagram.com/reel/DgLL_s-P/?id=4&x=y").as_deref(), Some("https://www.instagram.com/reel/DgLL_s-P"));
        assert_eq!(clip_url("https://www.tiktok.com/@a.b/video/123?lang=en").as_deref(), Some("https://www.tiktok.com/@a.b/video/123"));
        assert_eq!(clip_url("https://vm.tiktok.com/ZMabc/").as_deref(), Some("https://vm.tiktok.com/ZMabc"));
        for no in ["http://www.tiktok.com/@a/video/1", "https://evil.com/reel/x", "https://www.instagram.com/someone/",
                   "https://www.instagram.com/reel/../x", "https://instagram.com.evil.com/reel/x", "https://www.tiktok.com/@a/photo/1",
                   "https://www.instagram.com/reel/a%2fb", "https://vm.tiktok.com/"] {
            assert!(clip_url(no).is_none(), "{no}");
        }
        assert_eq!(first_clip("look https://www.instagram.com/p/Abc/, lol").as_deref(), Some("https://www.instagram.com/p/Abc"));
        assert!(first_clip("no links here").is_none());
        assert!(is_key(&key_of("x")) && !is_key("../etc") && !is_key(&"A".repeat(32)));
    }

    #[test]
    fn keeps_what_the_app_shows() {
        let info = json!({ "description": " hi ", "channel": "cat", "uploader": "Instagram", "like_count": 9, "comment_count": 2,
            "comments": [
                { "author": "a", "text": "meh", "like_count": 1, "parent": "root" },
                { "author": "b", "text": "best", "like_count": 5 },
                { "author": "c", "text": "a reply", "like_count": 50, "parent": "123" },
                { "author": "d", "text": "  " }
            ] });
        let c = summarize("https://x", &info);
        assert_eq!((c.text.as_deref(), c.author.as_deref(), c.likes, c.comment_count), (Some("hi"), Some("cat"), Some(9), Some(2)));
        assert_eq!(c.comments.iter().map(|c| c.t.as_str()).collect::<Vec<_>>(), ["best", "meh"]);
    }
}
