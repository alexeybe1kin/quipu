//! A small client for the Matrix client-server API: just what social-core needs
//! (login, sync, join, send, read receipts, ignore list, room members).

use serde_json::{Value, json};
use std::sync::RwLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use urlencoding::encode;

pub struct Matrix {
    http: reqwest::Client,
    /// For media: no total time limit, since a long video streams for a while.
    media_http: reqwest::Client,
    base: String,
    token: RwLock<String>,
    pub user: String,
    txn: AtomicU64,
}

#[derive(Debug)]
pub enum MxError {
    /// The access token is no longer valid; log in again.
    Unauthorized,
    Other(String),
}

impl std::fmt::Display for MxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self { Self::Unauthorized => write!(f, "Matrix rejected the access token"), Self::Other(e) => write!(f, "{e}") }
    }
}

type R<T> = Result<T, MxError>;

fn other<E: std::fmt::Display>(e: E) -> MxError { MxError::Other(e.to_string()) }

/// How long one /sync long-poll waits on the homeserver.
pub const SYNC_WAIT_MS: u64 = 30_000;

impl Matrix {
    pub fn new(base: &str, user: &str) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_millis(SYNC_WAIT_MS + 15_000))
            .build()
            .expect("HTTP client");
        let media_http = reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).build().expect("HTTP client");
        Self { http, media_http, base: base.to_string(), token: RwLock::new(String::new()), user: user.to_string(), txn: AtomicU64::new(0) }
    }

    pub fn set_token(&self, t: &str) { *self.token.write().expect("token lock") = t.to_string(); }

    async fn req(&self, method: reqwest::Method, path: &str, body: Option<Value>) -> R<Value> {
        let url = format!("{}/_matrix/client/v3{path}", self.base);
        let token = self.token.read().expect("token lock").clone();
        let mut rb = self.http.request(method, url).bearer_auth(token);
        if let Some(b) = body { rb = rb.json(&b) }
        let res = rb.send().await.map_err(other)?;
        let status = res.status();
        let v: Value = res.json().await.unwrap_or(Value::Null);
        if status == reqwest::StatusCode::UNAUTHORIZED { return Err(MxError::Unauthorized) }
        if !status.is_success() {
            return Err(MxError::Other(format!("{path}: {status} {}", v["errcode"].as_str().unwrap_or(""))));
        }
        Ok(v)
    }

    /// Password login; returns the access token and sets it.
    pub async fn login(&self, password: &str) -> R<String> {
        let localpart = self.user.trim_start_matches('@').split(':').next().unwrap_or_default();
        let body = json!({
            "type": "m.login.password",
            "identifier": { "type": "m.id.user", "user": localpart },
            "password": password,
            "initial_device_display_name": "Quipu social-core",
        });
        let res = self.http.post(format!("{}/_matrix/client/v3/login", self.base)).json(&body).send().await.map_err(other)?;
        let status = res.status();
        let v: Value = res.json().await.map_err(other)?;
        let token = v["access_token"].as_str().filter(|_| status.is_success())
            .ok_or_else(|| MxError::Other(format!("login failed: {status} {}", v["errcode"].as_str().unwrap_or(""))))?;
        self.set_token(token);
        Ok(token.to_string())
    }

    pub async fn whoami(&self) -> R<String> {
        let v = self.req(reqwest::Method::GET, "/account/whoami", None).await?;
        v["user_id"].as_str().map(str::to_string).ok_or_else(|| other("whoami: no user_id"))
    }

    pub async fn sync(&self, since: Option<&str>) -> R<Value> {
        let filter = encode(r#"{"room":{"timeline":{"limit":50}}}"#);
        let mut path = format!("/sync?timeout={SYNC_WAIT_MS}&filter={filter}");
        if let Some(s) = since { path.push_str(&format!("&since={}", encode(s))) }
        self.req(reqwest::Method::GET, &path, None).await
    }

    pub async fn join(&self, room: &str) -> R<()> {
        self.req(reqwest::Method::POST, &format!("/join/{}", encode(room)), Some(json!({}))).await.map(|_| ())
    }

    fn txn(&self) -> String { format!("q{}-{}", crate::when::now_ms(), self.txn.fetch_add(1, Ordering::Relaxed)) }

    /// Sends any room event; returns its event id.
    pub async fn send(&self, room: &str, kind: &str, content: &Value) -> R<String> {
        let path = format!("/rooms/{}/send/{kind}/{}", encode(room), self.txn());
        let v = self.req(reqwest::Method::PUT, &path, Some(content.clone())).await?;
        v["event_id"].as_str().map(str::to_string).ok_or_else(|| other("send: no event_id"))
    }

    /// Sends a text message; returns its event id.
    pub async fn send_text(&self, room: &str, body: &str) -> R<String> {
        self.send(room, "m.room.message", &text_content(body, None)).await
    }

    /// Takes back one of our own events (for example a reaction).
    pub async fn redact(&self, room: &str, event: &str) -> R<()> {
        let path = format!("/rooms/{}/redact/{}/{}", encode(room), encode(event), self.txn());
        self.req(reqwest::Method::PUT, &path, Some(json!({}))).await.map(|_| ())
    }

    /// Every current state event of a room (name, avatar, members, bridge info).
    pub async fn state(&self, room: &str) -> R<Vec<Value>> {
        let v = self.req(reqwest::Method::GET, &format!("/rooms/{}/state", encode(room)), None).await?;
        Ok(v.as_array().cloned().unwrap_or_default())
    }

    /// The newest `limit` events of a room, oldest first.
    pub async fn history(&self, room: &str, limit: u32) -> R<Vec<Value>> {
        let v = self.req(reqwest::Method::GET, &format!("/rooms/{}/messages?dir=b&limit={limit}", encode(room)), None).await?;
        let mut events = v["chunk"].as_array().cloned().unwrap_or_default();
        events.reverse();
        Ok(events)
    }

    /// A page of older events, oldest first, and where the next page starts (None: the room's beginning).
    pub async fn history_from(&self, room: &str, from: Option<&str>, limit: u32) -> R<(Vec<Value>, Option<String>)> {
        let from = from.map(|f| format!("&from={}", encode(f))).unwrap_or_default();
        let v = self.req(reqwest::Method::GET, &format!("/rooms/{}/messages?dir=b&limit={limit}{from}", encode(room)), None).await?;
        let mut events = v["chunk"].as_array().cloned().unwrap_or_default();
        events.reverse();
        Ok((events, v["end"].as_str().map(str::to_string)))
    }

    /// Starts a download of Matrix media (authenticated media API), or of a scaled thumbnail.
    pub async fn media(&self, server: &str, id: &str, thumb: Option<(u32, u32)>, range: Option<&str>) -> R<reqwest::Response> {
        let (server, id) = (encode(server), encode(id));
        let url = match thumb {
            Some((w, h)) => format!("{}/_matrix/client/v1/media/thumbnail/{server}/{id}?width={w}&height={h}&method=scale", self.base),
            None => format!("{}/_matrix/client/v1/media/download/{server}/{id}", self.base),
        };
        let token = self.token.read().expect("token lock").clone();
        let mut rb = self.media_http.get(url).bearer_auth(token);
        if let Some(r) = range { rb = rb.header(reqwest::header::RANGE, r) }
        rb.send().await.map_err(other)
    }

    /// A read receipt. `private` (m.read.private) moves our own read marker without telling them.
    pub async fn receipt(&self, room: &str, event: &str, private: bool) -> R<()> {
        let kind = if private { "m.read.private" } else { "m.read" };
        let path = format!("/rooms/{}/receipt/{kind}/{}", encode(room), encode(event));
        self.req(reqwest::Method::POST, &path, Some(json!({}))).await.map(|_| ())
    }

    /// Joined members other than us: (user id, display name).
    pub async fn others(&self, room: &str) -> R<Vec<(String, String)>> {
        let v = self.req(reqwest::Method::GET, &format!("/rooms/{}/joined_members", encode(room)), None).await?;
        let mut out: Vec<(String, String)> = v["joined"].as_object().into_iter().flatten()
            .filter(|(id, _)| **id != self.user)
            .map(|(id, m)| (id.clone(), m["display_name"].as_str().unwrap_or(id).to_string()))
            .collect();
        out.sort();
        Ok(out)
    }

    /// The room's tags as `{ "tags": { name: {} } }` (archived, favourite, ...).
    pub async fn tags(&self, room: &str) -> R<Value> {
        self.req(reqwest::Method::GET, &format!("/user/{}/rooms/{}/tags", encode(&self.user), encode(room)), None).await
    }

    /// Adds or removes one room tag.
    pub async fn set_tag(&self, room: &str, tag: &str, on: bool) -> R<()> {
        let path = format!("/user/{}/rooms/{}/tags/{}", encode(&self.user), encode(room), encode(tag));
        if on { self.req(reqwest::Method::PUT, &path, Some(json!({}))).await } else { self.req(reqwest::Method::DELETE, &path, None).await }.map(|_| ())
    }

    /// Our own profile: `{ displayname, avatar_url }` (either may be missing).
    pub async fn profile(&self) -> R<Value> {
        match self.req(reqwest::Method::GET, &format!("/profile/{}", encode(&self.user)), None).await {
            Err(MxError::Other(e)) if e.contains("404") => Ok(json!({})),
            r => r,
        }
    }

    /// Sets our profile photo (an `mxc://` URL, or "" for none). The homeserver updates every room we are in.
    pub async fn set_avatar(&self, mxc: &str) -> R<()> {
        let path = format!("/profile/{}/avatar_url", encode(&self.user));
        self.req(reqwest::Method::PUT, &path, Some(json!({ "avatar_url": mxc }))).await.map(|_| ())
    }

    /// Sets our display name. The homeserver updates every room we are in.
    pub async fn set_displayname(&self, name: &str) -> R<()> {
        let path = format!("/profile/{}/displayname", encode(&self.user));
        self.req(reqwest::Method::PUT, &path, Some(json!({ "displayname": name }))).await.map(|_| ())
    }

    /// Uploads media to the homeserver; returns its `mxc://` URL.
    pub async fn upload(&self, bytes: Vec<u8>, kind: &str, name: &str) -> R<String> {
        let url = format!("{}/_matrix/media/v3/upload?filename={}", self.base, encode(name));
        let token = self.token.read().expect("token lock").clone();
        let res = self.media_http.post(url).bearer_auth(token).header(reqwest::header::CONTENT_TYPE, kind).body(bytes)
            .send().await.map_err(other)?;
        let status = res.status();
        if status == reqwest::StatusCode::UNAUTHORIZED { return Err(MxError::Unauthorized) }
        let v: Value = res.json().await.unwrap_or(Value::Null);
        v["content_uri"].as_str().filter(|_| status.is_success()).map(str::to_string)
            .ok_or_else(|| MxError::Other(format!("upload: {status} {}", v["errcode"].as_str().unwrap_or(""))))
    }

    /// Adds users to our `m.ignored_user_list`: Matrix then hides everything they send, and they are never told.
    pub async fn ignore(&self, users: &[String]) -> R<()> {
        let path = format!("/user/{}/account_data/m.ignored_user_list", encode(&self.user));
        let mut list = match self.req(reqwest::Method::GET, &path, None).await {
            Ok(v) => v,
            Err(MxError::Other(e)) if e.contains("404") || e.contains("M_NOT_FOUND") => json!({}),
            Err(e) => return Err(e),
        };
        if !list["ignored_users"].is_object() { list["ignored_users"] = json!({}) }
        for u in users { list["ignored_users"][u] = json!({}) }
        self.req(reqwest::Method::PUT, &path, Some(list)).await.map(|_| ())
    }
}

/// A text message, optionally answering `reply_to`.
pub fn text_content(body: &str, reply_to: Option<&str>) -> Value {
    answering(json!({ "msgtype": "m.text", "body": body }), reply_to)
}

/// Any message content (text, sticker, photo…), made an answer to `reply_to` when there is one.
pub fn answering(mut content: Value, reply_to: Option<&str>) -> Value {
    if let Some(r) = reply_to.filter(|r| !r.is_empty()) { content["m.relates_to"] = json!({ "m.in_reply_to": { "event_id": r } }) }
    content
}

/// Which messenger a room comes from, by the bridge's puppet user ids (`@whatsapp_123:...`).
/// Plain Matrix rooms are "mx".
pub fn platform_of(user_ids: &[String]) -> &'static str {
    const PREFIXES: [(&str, &str); 5] = [
        ("whatsapp_", "wa"), ("instagram_", "ig"), ("meta_", "ig"), ("telegram_", "tg"), ("tiktok_", "tt"),
    ];
    for u in user_ids {
        let local = u.trim_start_matches('@');
        if let Some((_, pf)) = PREFIXES.iter().find(|(p, _)| local.starts_with(p)) { return pf }
    }
    "mx"
}

#[cfg(test)]
mod tests {
    use super::{answering, platform_of};
    use serde_json::json;

    #[test]
    fn a_sticker_can_answer_a_message() {
        let c = answering(json!({ "body": "Sticker", "url": "mxc://h/a" }), Some("$1"));
        assert_eq!(c["m.relates_to"]["m.in_reply_to"]["event_id"], "$1");
        assert_eq!(c["url"], "mxc://h/a");
        assert!(answering(json!({ "body": "x" }), None).get("m.relates_to").is_none());
    }

    #[test]
    fn detects_bridged_platforms() {
        assert_eq!(platform_of(&["@whatsapp_4917:home".into()]), "wa");
        assert_eq!(platform_of(&["@maya:home".into()]), "mx");
    }
}
