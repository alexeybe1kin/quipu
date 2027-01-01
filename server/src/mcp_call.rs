//! Runs one MCP tool: checks its arguments, keeps chats with AI off closed, counts what goes out, then calls the
//! owner API in this process (or the function in mcp_read.rs) and hands the answer back as text.

use crate::mcp::Mcp;
use crate::mcp_read;
use crate::mcp_tools::{Arg, Kind, Tool, Ty};
use axum::body::{Body, to_bytes};
use axum::http::{Request, header};
use base64ct::{Base64, Encoding};
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use tower::ServiceExt;
use urlencoding::encode;

/// The largest answer read from a route; also the largest file handed over.
pub const MAX_ANSWER: usize = 5 * 1024 * 1024;
const MAX_FILE: usize = 10 * 1024 * 1024;
/// Signed media links, tiny photos and waveforms mean nothing to an AI; view_media shows the picture itself.
const NOISE: [&str; 9] = ["photo", "photoFull", "src", "thumb", "img", "face", "wave", "video", "preview_url"];

pub type Args = Map<String, Value>;
type Out = Result<Vec<Value>, String>;

pub fn text(v: &Value) -> Vec<Value> { vec![json!({ "type": "text", "text": v.to_string() })] }
pub fn db<T>(r: crate::store::R<T>) -> Result<T, String> { r.map_err(|e| crate::api::internal(e).1) }

pub async fn run(mcp: &Mcp, tool: &Tool, given: &Value) -> Out {
    let args = check(tool, given)?;
    guard(mcp, tool, &args)?;
    if tool.kind == Kind::Send && !mcp.may_send() {
        return Err(format!("Stopped: at most {} outgoing actions a minute. Tell the owner instead of retrying.", mcp.per_minute()))
    }
    // What the AI did, for the server's log; never what a message said.
    let chat = args.get("chat").and_then(Value::as_str).unwrap_or_default();
    if tool.kind != Kind::Read { tracing::info!("mcp: {} {chat}", tool.name) }
    match tool.name {
        "send_file" => send_file(mcp, &args).await,
        _ if tool.route.1.is_empty() => mcp_read::run(mcp, tool.name, &args).await,
        _ => {
            let (path, body) = request(tool, &args);
            let (_, bytes) = call(mcp, tool.route.0, &path, "application/json", body.to_string().into_bytes()).await?;
            if bytes.is_empty() { return Ok(text(&json!({ "ok": true }))) }
            let mut v: Value = serde_json::from_slice(&bytes).map_err(|_| "Unreadable answer".to_string())?;
            clean(&mut v, &db(mcp.app.store().ai_off_rooms())?.into_iter().collect());
            Ok(text(&v))
        }
    }
}

fn fits(a: &Arg, v: &Value) -> bool {
    match a.ty {
        Ty::Text => v.is_string(),
        Ty::Int => v.is_i64(),
        Ty::Flag => v.is_boolean(),
        Ty::Texts => v.as_array().is_some_and(|l| l.iter().all(Value::is_string)),
        Ty::Ints => v.as_array().is_some_and(|l| l.iter().all(Value::is_i64)),
        Ty::One(all) => v.as_str().is_some_and(|s| all.contains(&s)),
    }
}

/// The arguments with nulls dropped, or what to fix.
fn check(tool: &Tool, given: &Value) -> Result<Args, String> {
    let given = match given { Value::Null => Map::new(), Value::Object(m) => m.clone(), _ => return Err("Arguments must be an object".into()) };
    let args: Args = given.into_iter().filter(|(_, v)| !v.is_null()).collect();
    for (k, v) in &args {
        let a = tool.args.iter().find(|a| a.name == k)
            .ok_or_else(|| format!("{} has no argument {k:?}. It takes: {}", tool.name, tool.args.iter().map(|a| a.name).collect::<Vec<_>>().join(", ")))?;
        if !fits(a, v) {
            return Err(match a.ty { Ty::One(all) => format!("{k} must be one of: {}", all.join(", ")), _ => format!("{k} has the wrong type") })
        }
    }
    match tool.args.iter().find(|a| a.must && !args.contains_key(a.name)) {
        Some(a) => Err(format!("{} is missing", a.name)),
        None => Ok(args),
    }
}

/// Every chat and message a tool names must be one the AI may open, and a message must be in the chat it is named with.
fn guard(mcp: &Mcp, tool: &Tool, args: &Args) -> Result<(), String> {
    const CLOSED: &str = "The owner has switched AI off for this chat, so no tool can open or change it. Only the owner can switch it back on, in the app.";
    let store = mcp.app.store();
    let off = db(store.ai_off_rooms())?;
    let open = |room: &str| -> Result<(), String> {
        if off.iter().any(|r| r == room) { return Err(CLOSED.into()) }
        if tool.name != "unblock_chat" && !db(store.has_room(room))? { return Err("No such chat".into()) }
        Ok(())
    };
    let chat = args.get("chat").and_then(Value::as_str);
    for c in chat.into_iter().chain(args.get("chats").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)) { open(c)? }
    for name in ["message", "reply_to"] {
        let Some(id) = args.get(name).and_then(Value::as_str) else { continue };
        let room = db(store.room_of_message(id))?.ok_or("No such message")?;
        open(&room)?;
        if tool.name != "forward_message" && chat.is_some_and(|c| c != room) { return Err("That message is not in this chat".into()) }
    }
    Ok(())
}

/// The path (with its query) and the JSON body for a route.
fn request(tool: &Tool, args: &Args) -> (String, Value) {
    let (method, mut path) = (tool.route.0, tool.route.1.to_string());
    let (mut query, mut body) = (Vec::new(), json!({}));
    for a in tool.args {
        let Some(v) = args.get(a.name) else { continue };
        let plain = v.as_str().map_or_else(|| v.to_string(), str::to_string);
        let slot = format!("{{{}}}", a.name);
        if path.contains(&slot) { path = path.replace(&slot, &encode(&plain)) }
        else if method == "GET" || a.key.starts_with('?') { query.push(format!("{}={}", a.key.trim_start_matches('?'), encode(&plain))) }
        else if let Some((outer, inner)) = a.key.split_once('.') { body[outer][inner] = v.clone() }
        else { body[a.key] = v.clone() }
    }
    if !query.is_empty() { path = format!("{path}?{}", query.join("&")) }
    (path, body)
}

/// Calls a route of the owner API; its error text comes back as the error.
pub async fn call(mcp: &Mcp, method: &str, path: &str, kind: &str, body: Vec<u8>) -> Result<(String, Vec<u8>), String> {
    let req = Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, kind).body(Body::from(body)).map_err(|_| "Bad arguments")?;
    let Ok(res) = mcp.api.clone().oneshot(req).await;
    let (status, mime) = (res.status(), res.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string());
    let bytes = to_bytes(res.into_body(), MAX_ANSWER).await.map_err(|_| "That is over 5 MB")?.to_vec();
    if status.is_success() { return Ok((mime, bytes)) }
    let said = String::from_utf8_lossy(&bytes).trim().to_string();
    Err(if said.is_empty() { format!("Quipu answered {status}") } else { said })
}

/// Drops what an AI has no use for, and list entries about chats with AI off.
fn clean(v: &mut Value, off: &HashSet<String>) {
    match v {
        Value::Object(m) => {
            m.retain(|k, _| !NOISE.contains(&k.as_str()) && !off.contains(k));
            m.values_mut().for_each(|x| clean(x, off));
        }
        Value::Array(l) => {
            l.retain(|x| !["chat", "id"].iter().any(|k| x[*k].as_str().is_some_and(|c| off.contains(c))));
            l.iter_mut().for_each(|x| clean(x, off));
        }
        _ => {}
    }
}

async fn send_file(mcp: &Mcp, args: &Args) -> Out {
    let get = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or_default();
    let data: String = get("data").split_whitespace().collect();
    let bytes = Base64::decode_vec(&data).map_err(|_| "data is not base64")?;
    if bytes.len() > MAX_FILE { return Err("The file must be under 10 MB".into()) }
    let mut path = format!("/v1/chats/{}/file?name={}&text={}", encode(get("chat")), encode(get("name")), encode(get("caption")));
    if get("mime").starts_with("image/") && let Ok(size) = image::ImageReader::new(std::io::Cursor::new(&bytes)).with_guessed_format().map_err(|_| ()).and_then(|r| r.into_dimensions().map_err(|_| ())) {
        path.push_str(&format!("&w={}&h={}", size.0, size.1)); // without its size the photo jumps while it loads
    }
    let mime = if get("mime").is_ascii() && !get("mime").contains(char::is_control) { get("mime") } else { "application/octet-stream" };
    let (_, out) = call(mcp, "POST", &path, mime, bytes).await?;
    let mut v: Value = serde_json::from_slice(&out).map_err(|_| "Unreadable answer")?;
    clean(&mut v, &HashSet::new());
    Ok(text(&v))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp_tools::TOOLS;

    fn tool(name: &str) -> &'static Tool { TOOLS.iter().find(|t| t.name == name).unwrap() }

    #[test]
    fn builds_paths_queries_and_bodies() {
        let args = |v: Value| v.as_object().unwrap().clone();
        let (p, b) = request(tool("react"), &args(json!({ "chat": "!a/b:h", "message": "$x?y", "emoji": "👍" })));
        assert_eq!((p.as_str(), b), ("/v1/chats/%21a%2Fb%3Ah/messages/%24x%3Fy/react", json!({ "key": "👍" })));
        let (p, b) = request(tool("schedule_message"), &args(json!({ "chat": "!a", "text": "hi", "at": "when:reply", "delay": [5, 9], "typing_seconds": 4 })));
        assert_eq!((p.as_str(), b), ("/v1/chats/%21a/scheduled", json!({ "text": "hi", "at": "when:reply", "delay": [5, 9], "typing": { "secs": 4 } })));
        assert_eq!(request(tool("search_gifs"), &args(json!({ "query": "a&b" }))).0, "/v1/gifs?q=a%26b");
        assert!(request(tool("transcribe_voice"), &args(json!({ "chat": "!a", "message": "$1", "lang": "he" }))).0.ends_with("/transcript?lang=he"));
    }

    #[test]
    fn says_what_is_wrong_with_arguments() {
        let t = tool("mark_read");
        assert!(check(t, &json!({ "chat": "!a" })).unwrap_err().contains("tell_them is missing"));
        assert!(check(t, &json!({ "chat": "!a", "tell_them": "yes" })).unwrap_err().contains("wrong type"));
        assert!(check(t, &json!({ "chat": "!a", "tell_them": true, "x": 1 })).unwrap_err().contains("no argument"));
        assert!(check(tool("block_chat"), &json!({ "chat": "!a", "how": "ban" })).unwrap_err().contains("hide, platform, everywhere"));
        assert!(check(tool("list_tags"), &Value::Null).is_ok());
    }

    #[test]
    fn cleans_noise_and_closed_chats() {
        let mut v = json!({ "photo": "/x", "l": [{ "chat": "!off", "quote": "secret" }, { "chat": "!a", "face": "/y" }], "!off": ["tag"] });
        clean(&mut v, &HashSet::from(["!off".to_string()]));
        assert_eq!(v, json!({ "l": [{ "chat": "!a" }] }));
    }
}
