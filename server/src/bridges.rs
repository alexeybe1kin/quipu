//! The mautrix bridges, reached through their provisioning API (bridgev2, /_matrix/provision/v3):
//! which ones run, whether an account is linked and connected, and the login: a QR (WhatsApp), or forms
//! the owner fills in (Instagram: username and password, a code, or cookies). What the owner types is
//! passed straight to the bridge on the same machine and never logged.

use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::time::Duration;
use urlencoding::encode;

/// One bridge social-core may talk to.
pub struct BridgeConf {
    pub pf: &'static str,
    pub url: String,
    pub secret: String,
    /// The bridge's `hs_token`: lets social-core hand it read receipts, which continuwuity does not pass to
    /// appservices (it sends them no ephemeral events). None: receipts stay on Matrix only.
    pub hs_token: Option<String>,
}

/// `Bridge` in the app. `unlinked: true` = the bridge runs but no account is connected yet.
#[derive(Serialize, Debug, PartialEq)]
pub struct BridgeStatus {
    pub pf: &'static str,
    pub up: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub unlinked: bool,
}

/// One step of a login, for the app: a QR to show, a form to fill in ("input" or "cookies"), or done.
#[derive(Serialize, Debug, Default)]
pub struct LoginStep {
    pub id: String,
    pub done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qr: Option<String>,
    /// The bridge's id for this step; the app sends it back with the answer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<LoginField>,
    /// Cookies step: the site whose cookies are wanted.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub site: Option<String>,
}

/// One box of a login form. `kind`: username, password, 2fa_code, email, phone_number, select, cookie...
#[derive(Serialize, Debug, PartialEq)]
pub struct LoginField {
    pub id: String,
    pub name: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
    pub required: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
}

/// What kind of form step the owner answered.
#[derive(Clone, Copy)]
pub enum Answer { Input, Cookies }

/// A bridge waits up to about a minute before it rotates the QR, so waits get a long time limit.
const WAIT_LIMIT: Duration = Duration::from_secs(150);
const QR_STEP: &str = "fi.mau.whatsapp.login.qr";

pub struct Bridges {
    list: Vec<BridgeConf>,
    http: reqwest::Client,
    owner: String,
    /// The owner's own puppets: Matrix ids (`@whatsapp_<own number>:…`) and display names, learnt from /whoami.
    own: std::sync::Mutex<Vec<String>>,
}

/// Login states in which messages flow (see mautrix-go bridgev2/status).
fn is_up(state: &str) -> bool { matches!(state, "CONNECTED" | "BACKFILLING") }

impl Bridges {
    pub fn new(list: Vec<BridgeConf>, owner: &str) -> Self {
        let http = reqwest::Client::builder().timeout(WAIT_LIMIT).build().expect("HTTP client");
        Self { list, http, owner: owner.to_string(), own: Default::default() }
    }

    pub fn find(&self, pf: &str) -> Option<&BridgeConf> { self.list.iter().find(|b| b.pf == pf) }
    pub fn all(&self) -> &[BridgeConf] { &self.list }

    /// The app's address book as the bridge knows it: one entry per person (`mxid`, `name`, `avatar_url`, `dm_room_mxid`).
    pub async fn contacts(&self, b: &BridgeConf) -> Result<Vec<Value>, String> {
        Ok(list(&self.call(b, reqwest::Method::GET, "/contacts").await?["contacts"]))
    }

    /// One person by what the app knows them by (a phone number, a user name); an error when the app has no such person.
    pub async fn resolve(&self, b: &BridgeConf, identifier: &str) -> Result<Value, String> {
        self.call(b, reqwest::Method::GET, &format!("/resolve_identifier/{}", encode(identifier))).await
    }

    /// People the app finds for these words (a user name search).
    pub async fn search(&self, b: &BridgeConf, query: &str) -> Result<Vec<Value>, String> {
        Ok(list(&self.send(b, reqwest::Method::POST, "/search_users", Some(&json!({ "query": query }))).await?["results"]))
    }

    /// The Matrix room of the one-to-one chat with this account (its Matrix id), made now if there is none.
    pub async fn create_dm(&self, b: &BridgeConf, user: &str) -> Result<String, String> {
        let v = self.call(b, reqwest::Method::POST, &format!("/create_dm/{}", encode(user))).await?;
        v["dm_room_mxid"].as_str().filter(|r| !r.is_empty()).map(str::to_string).ok_or_else(|| "the bridge named no room".to_string())
    }

    async fn call(&self, b: &BridgeConf, method: reqwest::Method, path: &str) -> Result<Value, String> {
        let body = (method == reqwest::Method::POST).then(|| json!({}));
        self.send(b, method, path, body.as_ref()).await
    }

    /// A provisioning call. On failure the bridge's own message (for example "wrong password") is the
    /// error, so the owner can read it; the request body is never part of an error or a log line.
    async fn send(&self, b: &BridgeConf, method: reqwest::Method, path: &str, body: Option<&Value>) -> Result<Value, String> {
        let sep = if path.contains('?') { '&' } else { '?' };
        let url = format!("{}/_matrix/provision/v3{path}{sep}user_id={}", b.url, encode(&self.owner));
        let mut rb = self.http.request(method, url).bearer_auth(&b.secret);
        if let Some(body) = body { rb = rb.json(body) }
        let res = rb.send().await.map_err(|e| format!("{} bridge: {}", b.pf, e.without_url()))?;
        let status = res.status();
        let v: Value = res.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            let code = v["errcode"].as_str().unwrap_or("");
            let route: String = path.split('/').take(3).collect::<Vec<_>>().join("/");
            tracing::warn!("{} bridge {route}: {status} {code}", b.pf);
            return Err(v["error"].as_str().filter(|e| !e.is_empty()).map(str::to_string)
                .unwrap_or_else(|| format!("{} bridge: {status} {code}", b.pf)));
        }
        Ok(v)
    }

    /// Tells every bridge that the owner read up to `event` in `room`, as the homeserver would
    /// (an appservice transaction with one m.receipt). The bridge then marks it read on the platform.
    pub async fn forward_receipt(&self, room: &str, event: &str) {
        let ts = crate::when::now_ms();
        let receipt = json!({ "type": "m.receipt", "room_id": room,
            "content": { (event): { "m.read": { (self.owner.as_str()): { "ts": ts } } } } });
        for b in &self.list {
            let Some(token) = &b.hs_token else { continue };
            let url = format!("{}/_matrix/app/v1/transactions/quipu-receipt-{ts}-{}", b.url, encode(event));
            let res = self.http.put(url).bearer_auth(token).json(&json!({ "events": [], "ephemeral": [receipt] })).send().await;
            match res {
                Ok(r) if r.status().is_success() => {}
                Ok(r) => tracing::warn!("{} bridge receipt: {}", b.pf, r.status()),
                Err(e) => tracing::warn!("{} bridge receipt: {e}", b.pf),
            }
        }
    }

    /// Tells every bridge that the owner is typing in `room` (or stopped), as the homeserver would
    /// (an appservice transaction with one m.typing). The bridge that owns the room shows it on the platform.
    pub async fn forward_typing(&self, room: &str, on: bool) {
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let users: Vec<&str> = if on { vec![self.owner.as_str()] } else { Vec::new() };
        let typing = json!({ "type": "m.typing", "room_id": room, "content": { "user_ids": users } });
        for b in &self.list {
            let Some(token) = &b.hs_token else { continue };
            let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let url = format!("{}/_matrix/app/v1/transactions/quipu-typing-{}-{n}", b.url, crate::when::now_ms());
            let res = self.http.put(url).bearer_auth(token).json(&json!({ "events": [], "ephemeral": [typing] })).send().await;
            match res {
                Ok(r) if r.status().is_success() => {}
                Ok(r) => tracing::warn!("{} bridge typing: {}", b.pf, r.status()),
                Err(e) => tracing::warn!("{} bridge typing: {}", b.pf, e.without_url()),
            }
        }
    }

    /// Every configured bridge. A bridge that does not answer counts as down.
    pub async fn status(&self) -> Vec<BridgeStatus> {
        let mut out = Vec::new();
        for b in &self.list {
            out.push(match self.call(b, reqwest::Method::GET, "/whoami").await {
                Ok(v) => { self.learn_own(b.pf, &v); status_of(b.pf, &v) }
                Err(e) => { tracing::warn!("{e}"); BridgeStatus { pf: b.pf, up: false, since: None, unlinked: false } }
            });
        }
        out
    }

    fn learn_own(&self, pf: &str, whoami: &Value) {
        let Some(prefix) = puppet_prefix(pf) else { return };
        let domain = self.owner.split_once(':').map(|(_, d)| d).unwrap_or_default();
        // WhatsApp may give the owner's puppet a "lid" id, so its display name (the login's name) counts too.
        let logins = whoami["logins"].as_array().cloned().unwrap_or_default();
        let ids = logins.iter().filter_map(|l| l["id"].as_str()).map(|id| format!("@{prefix}_{id}:{domain}"))
            .chain(logins.iter().filter_map(|l| l["name"].as_str()).map(str::to_string)).collect::<Vec<_>>();
        let mut own = self.own.lock().expect("own puppets");
        for id in ids { if !own.contains(&id) { own.push(id) } }
    }

    /// What is known so far, without asking the bridges.
    pub fn own_known(&self) -> Vec<String> { self.own.lock().expect("own puppets").clone() }

    /// A Matrix id seen to be the owner's own bridged account.
    pub fn add_own(&self, id: &str) {
        let mut own = self.own.lock().expect("own puppets");
        if !own.iter().any(|o| o == id) { own.push(id.to_string()) }
    }

    /// The owner's own accounts on the bridges, which sit in every bridged room but are not "the other person".
    pub async fn own_puppets(&self) -> Vec<String> {
        if self.own.lock().expect("own puppets").is_empty() && !self.list.is_empty() { self.status().await; }
        self.own.lock().expect("own puppets").clone()
    }

    /// Starts a login. `flow` is the bridge's flow id; none = the usual one (WhatsApp: the QR; others: the first).
    pub async fn start(&self, b: &BridgeConf, flow: Option<&str>) -> Result<LoginStep, String> {
        let flow = match flow {
            Some(f) => f.to_string(),
            None if b.pf == "wa" => "qr".to_string(),
            None => {
                let flows = self.call(b, reqwest::Method::GET, "/login/flows").await?;
                flows["flows"][0]["id"].as_str().ok_or("This app offers no way to sign in")?.to_string()
            }
        };
        step(&self.call(b, reqwest::Method::POST, &format!("/login/start/{}", encode(&flow))).await?)
    }

    /// Waits for the phone to scan, or for the next QR.
    pub async fn wait(&self, b: &BridgeConf, id: &str, step_id: Option<&str>) -> Result<LoginStep, String> {
        let path = format!("/login/step/{}/{}/display_and_wait", encode(id), encode(step_id.unwrap_or(QR_STEP)));
        step(&self.call(b, reqwest::Method::POST, &path).await?)
    }

    /// Sends what the owner filled in for a form step and returns the next step.
    pub async fn submit(&self, b: &BridgeConf, id: &str, step_id: &str, answer: Answer, values: &HashMap<String, String>) -> Result<LoginStep, String> {
        let kind = match answer { Answer::Input => "user_input", Answer::Cookies => "cookies" };
        let path = format!("/login/step/{}/{}/{kind}", encode(id), encode(step_id));
        step(&self.send(b, reqwest::Method::POST, &path, Some(&json!(values))).await?)
    }

    pub async fn cancel(&self, b: &BridgeConf, id: &str) -> Result<(), String> {
        self.call(b, reqwest::Method::POST, &format!("/login/cancel/{}", encode(id))).await.map(|_| ())
    }

    /// The owner's own profile on each linked app, as the bridge sees it (name, photo, handle). The bridges
    /// can read it but cannot change it (no bridge implements profile updates), and none has an About.
    pub async fn own_profiles(&self) -> Vec<AppProfile> {
        let mut out = Vec::new();
        for b in &self.list {
            let Ok(v) = self.call(b, reqwest::Method::GET, "/whoami").await else { continue };
            let Some(login) = v["logins"].as_array().and_then(|l| l.first()) else { continue };
            let p = &login["profile"];
            let text = |k: &str| p[k].as_str().filter(|x| !x.is_empty()).map(str::to_string);
            out.push(AppProfile {
                pf: b.pf,
                name: text("name").or_else(|| login["name"].as_str().map(str::to_string)).unwrap_or_default(),
                avatar: text("avatar"),
                handle: text("username").map(|u| format!("@{u}")).or_else(|| text("phone")),
            });
        }
        out
    }

    /// Creates a group on the app with these people (their Matrix ids in Quipu) and returns its Matrix room.
    pub async fn create_group(&self, b: &BridgeConf, name: &str, people: &[String]) -> Result<String, String> {
        let who = self.call(b, reqwest::Method::GET, "/whoami").await?;
        let login = who["logins"][0]["id"].as_str().ok_or("Connect this app first")?.to_string();
        let mut body = json!({ "participants": people });
        if !name.is_empty() { body["name"] = json!({ "name": name }); }
        let path = format!("/create_group/group?login_id={}", encode(&login));
        let v = self.send(b, reqwest::Method::POST, &path, Some(&body)).await?;
        if let Some(failed) = v["failed_participants"].as_object().filter(|f| !f.is_empty()) {
            tracing::warn!("{} bridge create_group: {} people not added", b.pf, failed.len());
        }
        v["mxid"].as_str().map(str::to_string).ok_or_else(|| "The app made no group".to_string())
    }
}

/// The owner's profile on one app. `avatar` is an `mxc://` URL.
pub struct AppProfile { pub pf: &'static str, pub name: String, pub avatar: Option<String>, pub handle: Option<String> }

fn puppet_prefix(pf: &str) -> Option<&'static str> {
    match pf { "wa" => Some("whatsapp"), "ig" => Some("instagram"), "tg" => Some("telegram"),
        "tt" => Some("tiktok"), _ => None }
}

fn status_of(pf: &'static str, whoami: &Value) -> BridgeStatus {
    let logins = whoami["logins"].as_array().cloned().unwrap_or_default();
    let Some(login) = logins.first() else { return BridgeStatus { pf, up: false, since: None, unlinked: true } };
    let state = login["state_event"].as_str().unwrap_or("UNKNOWN");
    let up = is_up(state);
    let since = (!up).then(|| login["state_ts"].as_i64()).flatten()
        .map(|s| crate::when::label(s * 1000, chrono::Local::now()));
    BridgeStatus { pf, up, since, unlinked: false }
}

/// Turns a bridge login step into what the app shows. Anything else (a passkey, a page Quipu would have
/// to open itself) is an error the owner must finish elsewhere.
fn step(v: &Value) -> Result<LoginStep, String> {
    let id = v["login_id"].as_str().ok_or("login step without login_id")?.to_string();
    let base = LoginStep {
        id, step: v["step_id"].as_str().map(str::to_string),
        text: v["instructions"].as_str().filter(|t| !t.is_empty()).map(str::to_string), ..Default::default()
    };
    match (v["type"].as_str(), v["display_and_wait"]["type"].as_str()) {
        (Some("complete"), _) => Ok(LoginStep { done: true, ..base }),
        (Some("display_and_wait"), Some("qr")) => {
            let data = v["display_and_wait"]["data"].as_str().ok_or("QR step without data")?;
            Ok(LoginStep { qr: Some(qr_svg(data)?), ..base })
        }
        (Some("user_input"), _) => {
            let fields: Vec<LoginField> = list(&v["user_input"]["fields"]).iter().filter_map(|f| Some(LoginField {
                id: f["id"].as_str()?.to_string(),
                name: f["name"].as_str().unwrap_or_default().to_string(),
                kind: f["type"].as_str().unwrap_or("text").to_string(),
                about: f["description"].as_str().filter(|d| !d.is_empty()).map(str::to_string),
                required: true,
                options: list(&f["options"]).iter().filter_map(|o| o.as_str().map(str::to_string)).collect(),
            })).collect();
            if fields.is_empty() { return Err("The app asked for a step Quipu can't show yet".into()) }
            Ok(LoginStep { kind: Some("input"), fields, ..base })
        }
        (Some("cookies"), _) => {
            let c = &v["cookies"];
            let fields = list(&c["fields"]).iter().filter_map(|f| {
                let id = f["id"].as_str()?.to_string();
                Some(LoginField { name: id.clone(), id, kind: "cookie".into(), about: None,
                    required: f["required"].as_bool().unwrap_or(false), options: vec![] })
            }).collect();
            Ok(LoginStep { kind: Some("cookies"), fields, site: c["url"].as_str().map(str::to_string), ..base })
        }
        _ => Err(base.text.unwrap_or_else(|| "The app asked for a step Quipu can't show yet".into())),
    }
}

fn list(v: &Value) -> Vec<Value> { v.as_array().cloned().unwrap_or_default() }

/// The QR as a small SVG image, drawn on the server so the app needs no QR library.
pub fn qr_svg(data: &str) -> Result<String, String> {
    let code = qrcode::QrCode::new(data.as_bytes()).map_err(|e| e.to_string())?;
    Ok(code.render::<qrcode::render::svg::Color>().min_dimensions(240, 240).quiet_zone(true).build())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_bridge_state() {
        let none = status_of("wa", &json!({ "logins": [] }));
        assert!(none.unlinked && !none.up);
        let ok = status_of("wa", &json!({ "logins": [{ "state_event": "CONNECTED", "state_ts": 1 }] }));
        assert!(ok.up && !ok.unlinked && ok.since.is_none());
        let down = status_of("wa", &json!({ "logins": [{ "state_event": "TRANSIENT_DISCONNECT", "state_ts": 1 }] }));
        assert!(!down.up && down.since.is_some());
        assert_eq!(serde_json::to_string(&none).unwrap(), r#"{"pf":"wa","up":false,"unlinked":true}"#);
    }

    #[test]
    fn reads_login_steps() {
        let qr = step(&json!({ "login_id": "l1", "type": "display_and_wait", "display_and_wait": { "type": "qr", "data": "2@abc" } })).unwrap();
        assert!(!qr.done && qr.qr.unwrap().contains("<svg"));
        assert!(step(&json!({ "login_id": "l1", "type": "complete" })).unwrap().done);
        assert!(step(&json!({ "login_id": "l1", "type": "webauthn", "instructions": "Use your key" })).is_err());
        let form = step(&json!({ "login_id": "l1", "type": "user_input", "step_id": "s.cred", "instructions": "Sign in",
            "user_input": { "fields": [{ "type": "username", "id": "username", "name": "Username" },
                                       { "type": "password", "id": "password", "name": "Password", "description": "" }] } })).unwrap();
        assert_eq!((form.kind, form.step.as_deref(), form.fields.len(), form.fields[1].kind.as_str()), (Some("input"), Some("s.cred"), 2, "password"));
        assert!(form.fields[1].about.is_none());
        let ck = step(&json!({ "login_id": "l1", "type": "cookies", "step_id": "s.ck", "cookies": { "url": "https://www.instagram.com/",
            "fields": [{ "id": "sessionid", "required": true }, { "id": "mid", "required": false }] } })).unwrap();
        assert_eq!((ck.kind, ck.fields[0].required, ck.fields[1].required), (Some("cookies"), true, false));
        assert_eq!(ck.site.as_deref(), Some("https://www.instagram.com/"));
    }
}
