//! Photos, videos, voice notes and files for the app. Matrix media needs the owner's access token,
//! which the app never sees, so social-core hands out signed paths (`/v1/media/{server}/{id}?s=…`)
//! that <img>, <video> and <audio> can load directly, and streams the file from Matrix.

use crate::App;
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::sync::Arc;

pub struct Signer([u8; 32]);

impl Signer {
    /// The key comes from the device tokens: revoking a token also ends the media links it could see.
    pub fn new(tokens: &[String]) -> Self {
        let mut h = Sha256::new();
        h.update(b"quipu media links v1");
        for t in tokens { h.update(t.as_bytes()); h.update([0]); }
        Self(h.finalize().into())
    }

    fn sig(&self, server: &str, id: &str) -> String {
        let mut m = Hmac::<Sha256>::new_from_slice(&self.0).expect("any key size works");
        m.update(format!("{server}/{id}").as_bytes());
        m.finalize().into_bytes()[..16].iter().map(|b| format!("{b:02x}")).collect()
    }

    fn ok(&self, server: &str, id: &str, sig: &str) -> bool { crate::config::same_secret(&self.sig(server, id), sig) }

    /// `mxc://server/id` -> `/v1/media/server/id?s=…`, with `&w=&h=` for a thumbnail. None for anything else.
    pub fn path(&self, mxc: &str, thumb: Option<(u32, u32)>) -> Option<String> {
        let (server, id) = mxc.strip_prefix("mxc://")?.split_once('/')?;
        if server.is_empty() || id.is_empty() || id.contains('/') { return None }
        let mut p = format!("/v1/media/{server}/{id}?s={}", self.sig(server, id));
        if let Some((w, h)) = thumb { p.push_str(&format!("&w={w}&h={h}")) }
        Some(p)
    }

    /// A fetched clip's video: `/v1/clips/{key}/video?s=…` (signed apart from Matrix media by the "clip" prefix).
    pub fn clip_path(&self, key: &str) -> String { format!("/v1/clips/{key}/video?s={}", self.sig("clip", key)) }
    pub fn clip_ok(&self, key: &str, sig: &str) -> bool { self.ok("clip", key, sig) }
}

#[derive(Deserialize)]
pub struct MediaQuery { s: String, w: Option<u32>, h: Option<u32> }

/// GET /v1/media/{server}/{id}: checked by signature, not by device token.
pub async fn get(State(app): State<Arc<App>>, Path((server, id)): Path<(String, String)>, Query(q): Query<MediaQuery>, headers: HeaderMap) -> Response {
    if !app.signer.ok(&server, &id, &q.s) { return (StatusCode::FORBIDDEN, "Bad media link").into_response() }
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let thumb = q.w.zip(q.h).map(|(w, h)| (w.clamp(16, 1600), h.clamp(16, 1600)));
    let res = match app.mx.media(&server, &id, thumb, range).await {
        Ok(r) => r,
        Err(e) => { tracing::warn!("media {server}/{id}: {e}"); return (StatusCode::BAD_GATEWAY, "Couldn't get that file").into_response() }
    };
    let status = StatusCode::from_u16(res.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    if !status.is_success() { return (status, "Couldn't get that file").into_response() }
    let mut out = Response::builder().status(status);
    for name in [header::CONTENT_TYPE, header::CONTENT_LENGTH, header::CONTENT_RANGE, header::ACCEPT_RANGES] {
        if let Some(v) = res.headers().get(name.as_str()).and_then(|v| HeaderValue::from_bytes(v.as_bytes()).ok()) {
            out = out.header(name, v);
        }
    }
    // Matrix media never changes, so the browser may keep it.
    out = out.header(header::CACHE_CONTROL, "private, max-age=31536000, immutable")
        .header("X-Content-Type-Options", "nosniff")
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox");
    out.body(Body::from_stream(res.bytes_stream())).unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signs_and_checks_media_paths() {
        let s = Signer::new(&["a".repeat(24)]);
        let p = s.path("mxc://home/abc", None).unwrap();
        let sig = p.split("s=").nth(1).unwrap();
        assert!(s.ok("home", "abc", sig));
        assert!(!s.ok("home", "abd", sig));
        assert!(!Signer::new(&["b".repeat(24)]).ok("home", "abc", sig));
        assert!(s.path("https://x/y", None).is_none());
        assert!(s.path("mxc://home/a/b", None).is_none());
        assert!(s.path("mxc://home/abc", Some((96, 96))).unwrap().ends_with("&w=96&h=96"));
    }
}
