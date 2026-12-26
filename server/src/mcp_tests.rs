//! The /mcp endpoint end to end, against a small stand-in for the Matrix server.

use super::*;
use crate::store::{RoomInfo, Setting, Store};
use crate::store_msgs::NewEvent;
use axum::body::{Body, to_bytes};
use axum::extract::Query;
use axum::http::Request;
use axum::routing::{get, put};
use std::collections::HashMap;
use tower::ServiceExt;

const DEVICE: &str = "device-token-device-token";
const FULL: &str = "full-token-full-token-full";
const READ: &str = "read-token-read-token-read";
type Sent = Arc<Mutex<Vec<Value>>>;

/// Keeps what is sent, and has two pages of older history.
async fn matrix(sent: Sent) -> String {
    let older = |Query(q): Query<HashMap<String, String>>| async move {
        let ev = |id: &str, ts: i64, body: &str| json!({ "type": "m.room.message", "event_id": id, "sender": "@me:h", "origin_server_ts": ts, "content": { "msgtype": "m.text", "body": body } });
        Json(match q.get("from").map(String::as_str) {
            None => json!({ "chunk": [ev("$old2", 20, "second")], "end": "p2" }),
            _ => json!({ "chunk": [ev("$old1", 10, "the very first")] }),
        })
    };
    let app = Router::new()
        .route("/_matrix/client/v3/rooms/{room}/send/{kind}/{txn}", put(move |Json(b): Json<Value>| async move {
            let mut s = sent.lock().unwrap();
            s.push(b);
            Json(json!({ "event_id": format!("$sent{}", s.len()) }))
        }))
        .route("/_matrix/client/v3/rooms/{room}/messages", get(older));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    url
}

struct Rig { router: Router, app: Arc<App>, sent: Sent }

async fn rig(full: &[&str], per_min: usize) -> Rig {
    let sent = Sent::default();
    let own = |l: &[&str]| l.iter().map(|t| t.to_string()).collect::<Vec<_>>();
    let cfg = Config { listen: "127.0.0.1:0".parse().unwrap(), db: String::new(), tokens: own(&[DEVICE]), mcp_tokens: own(full),
        mcp_read_tokens: if full.is_empty() { vec![] } else { own(&[READ]) }, mcp_sends_per_min: per_min, matrix_url: matrix(sent.clone()).await,
        matrix_user: "@me:h".into(), matrix_password: String::new(), origins: own(&["http://localhost:1420"]), bridges: vec![],
        clips_dir: std::env::temp_dir().to_string_lossy().into(), ytdlp: vec![], ytdlp_cookies: None };
    let s = Store::open(":memory:").unwrap();
    for (id, name, group) in [("!a", "Маша", false), ("!g", "Judo Team", true), ("!off", "Private", false), ("!hid", "Hidden", false)] {
        s.upsert_room(id, &RoomInfo { name, pf: "wa", photo: None, group, peer: (!group).then_some("@whatsapp_1:h") }).unwrap();
        s.set_members(id, &[("@x:h".into(), "Omer".into(), None)]).unwrap();
    }
    let add = |room, id, ts, me, content: Value| { s.add_event(&NewEvent { room, id, ts, sender: if me { "@me:h" } else { "@x:h" }, me, content: &content }, true).unwrap(); };
    let say = |t: &str| json!({ "msgtype": "m.text", "body": t });
    add("!a", "$1", 1_000, false, say("Привет, КАК дела"));
    add("!a", "$2", 2_000, true, say("fine"));
    add("!a", "$3", 2_000, false, say("same moment"));
    add("!a", "$4", 4_000, false, json!({ "msgtype": "m.file", "body": "Report.pdf", "filename": "Report.pdf", "url": "mxc://h/f" }));
    add("!g", "$g", 5_000, false, say("training at 18"));
    add("!off", "$off", 6_000, false, say("training secret"));
    add("!hid", "$hid", 7_000, false, say("training hidden"));
    s.set_flag("!off", Setting::AiOff, 1).unwrap();
    s.set_flag("!hid", Setting::Hidden, 1).unwrap();
    s.set("owner_tz", "Asia/Jerusalem").unwrap();
    let app = Arc::new(App { store: Mutex::new(s), mx: crate::matrix::Matrix::new(&cfg.matrix_url, &cfg.matrix_user), tx: tokio::sync::broadcast::channel(16).0,
        bridges: crate::bridges::Bridges::new(vec![], &cfg.matrix_user), signer: crate::media::Signer::new(&cfg.tokens),
        clips: crate::clips::Clips::new(cfg.clips_dir.clone().into(), vec![], None), refresh: Default::default(), push: Default::default(),
        typing: Default::default(), tokens: cfg.tokens.clone(), password: String::new() });
    Rig { router: crate::api::router(app.clone(), &cfg), app, sent }
}

impl Rig {
    async fn http(&self, token: &str, extra: &[(&str, &str)], body: Value) -> (StatusCode, Value) {
        let mut r = Request::post("/mcp").header("authorization", format!("Bearer {token}")).header("content-type", "application/json");
        for (k, v) in extra { r = r.header(*k, *v) }
        let res = self.router.clone().oneshot(r.body(Body::from(body.to_string())).unwrap()).await.unwrap();
        let status = res.status();
        (status, serde_json::from_slice(&to_bytes(res.into_body(), 1 << 20).await.unwrap()).unwrap_or_default())
    }
    /// A tool's answer: its text as JSON, or its error.
    async fn tool(&self, token: &str, name: &str, args: Value) -> Result<Value, String> {
        let (_, v) = self.http(token, &[], json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": name, "arguments": args } })).await;
        let t = v["result"]["content"][0]["text"].as_str().unwrap_or_else(|| panic!("{v}")).to_string();
        if v["result"]["isError"] == true { Err(t) } else { Ok(serde_json::from_str(&t).unwrap()) }
    }
}

fn ids(v: &Value) -> Vec<&str> { v["messages"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect() }

#[tokio::test]
async fn tokens_open_only_their_own_door() {
    let r = rig(&[FULL], 10).await;
    let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
    assert_eq!(r.http("wrong", &[], list.clone()).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(r.http(DEVICE, &[], list.clone()).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(r.http(FULL, &[("origin", "https://evil.example")], list.clone()).await.0, StatusCode::FORBIDDEN);
    let all = r.http(FULL, &[], list.clone()).await.1["result"]["tools"].as_array().unwrap().len();
    let (_, read) = r.http(READ, &[], list.clone()).await;
    let read = read["result"]["tools"].as_array().unwrap();
    assert!(read.len() < all && read.iter().all(|t| t["annotations"]["readOnlyHint"] == true));
    assert!(r.tool(READ, "send_message", json!({ "chat": "!a", "text": "x" })).await.unwrap_err().contains("only read"));
    let api = Request::get("/v1/chats").header("authorization", format!("Bearer {FULL}")).body(Body::empty()).unwrap();
    assert_eq!(r.router.clone().oneshot(api).await.unwrap().status(), StatusCode::UNAUTHORIZED);
    assert_eq!(rig(&[], 10).await.http(FULL, &[], list).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn speaks_the_current_and_the_older_revisions() {
    let r = rig(&[FULL], 10).await;
    let (_, v) = r.http(FULL, &[], json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize", "params": { "protocolVersion": "2025-06-18" } })).await;
    assert_eq!(v["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(r.http(FULL, &[], json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await.0, StatusCode::ACCEPTED);
    let ask = |method: &str, version: &str| json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": { "name": "list_tags", "_meta": { (META_VERSION): version } } });
    let head = |m: &'static str| [("mcp-protocol-version", MODERN), ("mcp-method", m), ("mcp-name", "=?base64?bGlzdF90YWdz?=")];
    let (_, v) = r.http(FULL, &head("server/discover"), ask("server/discover", MODERN)).await;
    assert_eq!((v["result"]["supportedVersions"][0].as_str(), v["result"]["resultType"].as_str()), (Some(MODERN), Some("complete")));
    assert_eq!(r.http(FULL, &head("tools/call"), ask("tools/call", MODERN)).await.1["result"]["isError"], false);
    let (s, v) = r.http(FULL, &head("tools/list"), ask("tools/call", MODERN)).await;
    assert_eq!((s, v["error"]["code"].as_i64()), (StatusCode::BAD_REQUEST, Some(-32020)));
    let (s, v) = r.http(FULL, &[("mcp-protocol-version", "2099-01-01")], ask("tools/list", "2099-01-01")).await;
    assert_eq!((s, v["error"]["code"].as_i64()), (StatusCode::BAD_REQUEST, Some(-32022)));
    assert_eq!(r.http(FULL, &head("nope"), ask("nope", MODERN)).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn reads_pages_and_searches_what_ai_may_see() {
    let r = rig(&[FULL], 10).await;
    let v = r.tool(READ, "list_chats", json!({})).await.unwrap();
    let off = v["chats"].as_array().unwrap().iter().find(|c| c["id"] == "!off").unwrap();
    assert!(v["total"] == 3 && off["aiOff"] == true && off.get("last").is_none(), "{v}");
    assert_eq!(r.tool(READ, "list_chats", json!({ "show": "unanswered" })).await.unwrap()["chats"][0]["id"], "!a");
    let v = r.tool(READ, "read_chat", json!({ "chat": "!a", "limit": 2 })).await.unwrap();
    assert_eq!((ids(&v), v["earlier"].as_str()), (vec!["$3", "$4"], Some("$3")));
    assert_eq!((v["messages"][0]["from"].as_str(), v["messages"][0]["time"].as_str()), (Some("Маша"), Some("1970-01-01T02:00:02+02:00")));
    let v = r.tool(READ, "read_chat", json!({ "chat": "!a", "limit": 2, "before": "$3" })).await.unwrap();
    assert_eq!((ids(&v), v["oldestKept"].as_bool()), (vec!["$1", "$2"], Some(true)), "messages of the same moment are not skipped");
    assert_eq!(ids(&r.tool(READ, "read_chat", json!({ "chat": "!a", "after": "1970-01-01T00:00:02Z" })).await.unwrap()), vec!["$2", "$3", "$4"]);
    assert_eq!(r.app.store().chat("!a", &r.app.signer).unwrap().unwrap().unread, 2, "reading here marks nothing read");
    let find = |q: Value| async { r.tool(READ, "search_messages", q).await.unwrap() };
    assert_eq!(ids(&find(json!({ "query": "как ПРИВЕТ" })).await), vec!["$1"]);
    assert_eq!(ids(&find(json!({ "query": "training" })).await), vec!["$g"], "not AI-off or hidden chats");
    assert_eq!(ids(&find(json!({ "query": "report", "kind": "file" })).await), vec!["$4"]);
    assert_eq!(ids(&find(json!({ "from": "omer", "chat": "!g" })).await), vec!["$g"]);
    assert_eq!(ids(&find(json!({ "from": "me" })).await), vec!["$2"]);
    for (tool, args) in [("read_chat", json!({ "chat": "!off" })), ("get_message", json!({ "chat": "!a", "message": "$off" })), ("search_messages", json!({ "query": "x", "chat": "!off" })),
        ("forward_message", json!({ "chat": "!a", "message": "$off" })), ("read_chat", json!({ "chat": "!hid" })), ("forward_message", json!({ "chat": "!a", "message": "$hid" })),
        ("send_message", json!({ "chat": "!off", "text": "x" })), ("react", json!({ "chat": "!a", "message": "$g", "emoji": "👍" })), ("read_chat", json!({ "chat": "!a", "before": "soon" }))] {
        assert!(r.tool(FULL, tool, args.clone()).await.is_err(), "{tool} {args}");
    }
    assert!(r.sent.lock().unwrap().is_empty());
}

#[tokio::test]
async fn acts_through_the_owner_api_within_the_limit() {
    let r = rig(&[FULL], 2).await;
    let v = r.tool(FULL, "send_message", json!({ "chat": "!a", "text": "on my way", "reply_to": "$1" })).await.unwrap();
    assert_eq!((v["id"].as_str(), v["t"].as_str()), (Some("$sent1"), Some("on my way")));
    assert_eq!(r.sent.lock().unwrap()[0]["m.relates_to"]["m.in_reply_to"]["event_id"], "$1");
    r.tool(FULL, "update_chat", json!({ "chat": "!g", "muted": true, "priority": 3 })).await.unwrap();
    let c = r.app.store().chat("!g", &r.app.signer).unwrap().unwrap();
    assert!(c.muted && c.prio == 3);
    r.tool(FULL, "schedule_message", json!({ "chat": "!a", "text": "later", "at": "2100-01-01T10:00:00+02:00" })).await.unwrap();
    let v = r.tool(FULL, "read_chat", json!({ "chat": "!a" })).await.unwrap();
    assert_eq!(v["scheduled"][0]["at"], "2100-01-01T10:00:00+02:00");
    r.tool(FULL, "cancel_scheduled", json!({ "chat": "!a", "message": v["scheduled"][0]["id"] })).await.unwrap();
    assert!(r.tool(FULL, "send_message", json!({ "chat": "!a", "text": "third" })).await.unwrap_err().contains("at most 2"));
    assert_eq!(r.sent.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn loads_older_history_once() {
    let r = rig(&[FULL], 10).await;
    let v = r.tool(READ, "load_older_messages", json!({ "chat": "!a" })).await.unwrap();
    assert_eq!((v["added"].as_i64(), v["start"].as_bool()), (Some(2), Some(true)));
    assert_eq!(ids(&r.tool(READ, "search_messages", json!({ "query": "very first" })).await.unwrap()), vec!["$old1"]);
    assert_eq!(r.app.store().chat("!a", &r.app.signer).unwrap().unwrap().unread, 2, "old messages of the owner's do not clear unread");
    assert_eq!(r.tool(READ, "load_older_messages", json!({ "chat": "!a" })).await.unwrap()["added"], 0);
}

/// Every tool's path is a route of the owner API with that method: a method nobody serves is answered with the ones served.
#[tokio::test]
async fn every_tool_has_its_route() {
    let r = rig(&[FULL], 10).await;
    for t in mcp_tools::TOOLS.iter().filter(|t| !t.route.1.is_empty()) {
        let path = t.route.1.split('/').map(|p| if p.starts_with('{') { "1" } else { p }).collect::<Vec<_>>().join("/");
        let req = Request::builder().method("TRACE").uri(&path).header("authorization", format!("Bearer {DEVICE}")).body(Body::empty()).unwrap();
        let res = r.router.clone().oneshot(req).await.unwrap();
        let served = res.headers().get("allow").map(|v| v.to_str().unwrap().to_string()).unwrap_or_default();
        assert!(served.split(',').any(|m| m == t.route.0), "{}: {} {path}, served: {served}", t.name, t.route.0);
    }
}
