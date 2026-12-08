//! Look up: public accounts that use the same user name as a contact. The user name comes from the app the
//! contact wrote from (the bridge knows it) or from one the owner types. Each site is asked one plain question,
//! "does a public profile with this name exist?", the way a browser would; nothing is logged in, no leaked data,
//! phone numbers or people-search sites are used. A match is a lead, not proof: the owner links an account to
//! the contact by hand (lookup_links). Sites that refuse such questions are listed for the owner to open.

use crate::api::{Res, bad, internal};
use crate::store::{R, Store};
use crate::{App, ai_model, emergency, when};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Duration;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS lookups(room TEXT PRIMARY KEY, result TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lookup_links(room TEXT NOT NULL, url TEXT NOT NULL, site TEXT NOT NULL, handle TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '', made INTEGER NOT NULL, PRIMARY KEY(room, url));";

const LIMIT: Duration = Duration::from_secs(12);
/// A profile page says who it is near its top; the rest is not read.
const MAX_PAGE: usize = 600 * 1024;
const MAX_HANDLES: usize = 3;
const MAX_TITLE: usize = 90;
const AGENT: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

/// How a site's answer is read.
#[derive(Clone, Copy)]
enum Rule { /** 200 exists, 404 does not */ Status, /** exists when the page has this text */ Has(&'static str), /** exists unless the page has this text */ Lacks(&'static str), /** the site answers no such question */ Ask }

#[derive(Clone, Copy)]
struct Site { key: &'static str, name: &'static str, page: &'static str, probe: &'static str, rule: Rule, pf: &'static str }

const fn site(key: &'static str, name: &'static str, page: &'static str, rule: Rule) -> Site { Site { key, name, page, probe: page, rule, pf: "" } }

/// `{}` is the user name. Rules were checked from the server against a real and a made-up name (2026-12-08).
const SITES: &[Site] = &[
    Site { pf: "ig", ..site("instagram", "Instagram", "https://www.instagram.com/{}/", Rule::Ask) },
    Site { pf: "tt", probe: "https://www.tiktok.com/oembed?url=https://www.tiktok.com/@{}", ..site("tiktok", "TikTok", "https://www.tiktok.com/@{}", Rule::Status) },
    Site { pf: "tg", ..site("telegram", "Telegram", "https://t.me/{}", Rule::Has("tgme_page_title")) },
    site("x", "X", "https://x.com/{}", Rule::Status),
    site("youtube", "YouTube", "https://www.youtube.com/@{}", Rule::Status),
    site("snapchat", "Snapchat", "https://www.snapchat.com/add/{}", Rule::Status),
    site("github", "GitHub", "https://github.com/{}", Rule::Status),
    site("soundcloud", "SoundCloud", "https://soundcloud.com/{}", Rule::Status),
    site("pinterest", "Pinterest", "https://www.pinterest.com/{}/", Rule::Has("Profile | Pinterest")),
    site("linktree", "Linktree", "https://linktr.ee/{}", Rule::Status),
    site("steam", "Steam", "https://steamcommunity.com/id/{}", Rule::Lacks("could not be found")),
    site("facebook", "Facebook", "https://www.facebook.com/{}", Rule::Ask),
    site("threads", "Threads", "https://www.threads.net/@{}", Rule::Ask),
    site("twitch", "Twitch", "https://www.twitch.tv/{}", Rule::Ask),
    site("reddit", "Reddit", "https://www.reddit.com/user/{}", Rule::Ask),
];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    site: String, name: String, handle: String, url: String,
    /// "found", "none", or "open": the site would not say, the owner can open the link.
    state: String,
    #[serde(default)] title: String,
    /// The page shows the contact's name.
    #[serde(default)] name_match: bool,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Lookup { handles: Vec<String>, hits: Vec<Hit>, #[serde(default)] summary: String, ts: i64 }

#[derive(Serialize, Deserialize, Clone)]
struct Link { site: String, handle: String, url: String, #[serde(default)] title: String }

struct Who { name: String, pf: String, peer: Option<String>, group: bool, ai_off: bool }

impl Store {
    fn who(&self, room: &str) -> R<Option<Who>> {
        self.0.query_row("SELECT name, pf, peer, grp, coalesce(ai_off,0) FROM rooms WHERE id=?1", [room],
            |r| Ok(Who { name: r.get(0)?, pf: r.get(1)?, peer: r.get(2)?, group: r.get(3)?, ai_off: r.get(4)? })).optional()
    }
    fn saved_lookup(&self, room: &str) -> R<Option<Lookup>> {
        let text: Option<String> = self.0.query_row("SELECT result FROM lookups WHERE room=?1", [room], |r| r.get(0)).optional()?;
        Ok(text.and_then(|t| serde_json::from_str(&t).ok()))
    }
    fn save_lookup(&self, room: &str, l: &Lookup) -> R<()> {
        let text = serde_json::to_string(l).unwrap_or_else(|_| "{}".into());
        self.0.execute("INSERT INTO lookups(room,result,ts) VALUES(?1,?2,?3) ON CONFLICT(room) DO UPDATE SET result=excluded.result, ts=excluded.ts", params![room, text, l.ts]).map(|_| ())
    }
    pub fn has_lookup(&self, room: &str) -> R<bool> { self.0.prepare("SELECT 1 FROM lookups WHERE room=?1")?.exists([room]) }
    fn links(&self, room: &str) -> R<Vec<Link>> {
        self.0.prepare("SELECT site, handle, url, title FROM lookup_links WHERE room=?1 ORDER BY made")?
            .query_map([room], |r| Ok(Link { site: r.get(0)?, handle: r.get(1)?, url: r.get(2)?, title: r.get(3)? }))?.collect()
    }
    fn add_link(&self, room: &str, l: &Link, now: i64) -> R<()> {
        self.0.execute("INSERT OR REPLACE INTO lookup_links(room,url,site,handle,title,made) VALUES(?1,?2,?3,?4,?5,?6)", params![room, l.url, l.site, l.handle, l.title, now]).map(|_| ())
    }
    fn remove_link(&self, room: &str, url: &str) -> R<bool> { Ok(self.0.execute("DELETE FROM lookup_links WHERE room=?1 AND url=?2", params![room, url])? > 0) }
}

/// A user name as sites allow it: letters, digits, dot, underscore, dash. Anything else is refused, so a
/// name can never change which address is asked.
pub fn clean_handle(s: &str) -> Option<String> {
    let h = s.trim().trim_start_matches('@').to_lowercase();
    (h.len() >= 3 && h.len() <= 40 && !h.starts_with('-') && h.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))).then_some(h)
}

/// User names in a bridge's `identifiers` ("instagram:some.name", "tel:+972…"): phone numbers and mail are left out.
fn handles_in(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = ids.iter().filter_map(|i| i.split_once(':'))
        .filter(|(kind, _)| !matches!(*kind, "tel" | "phone" | "mailto" | "email"))
        .filter_map(|(_, v)| clean_handle(v)).filter(|h| !h.chars().all(|c| c.is_ascii_digit())).collect();
    out.dedup();
    out.truncate(MAX_HANDLES);
    out
}

/// The user names the contact's own app knows them by.
async fn known_handles(app: &App, who: &Who) -> Vec<String> {
    let (Some(peer), Some(bridge)) = (who.peer.as_deref(), app.bridges.find(&who.pf)) else { return Vec::new() };
    let ids = |v: &serde_json::Value| -> Vec<String> { v["identifiers"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect() };
    // "@instagram_123:server" is account 123 on the app.
    let net_id = peer.trim_start_matches('@').split(':').next().and_then(|l| l.split_once('_')).map(|p| p.1).unwrap_or_default();
    if let Ok(v) = app.bridges.resolve(bridge, net_id).await { let h = handles_in(&ids(&v)); if !h.is_empty() { return h } }
    let mine = |list: &[serde_json::Value]| list.iter().find(|v| v["mxid"].as_str() == Some(peer)).map(|v| handles_in(&ids(v))).unwrap_or_default();
    if let Ok(list) = app.bridges.contacts(bridge).await { let h = mine(&list); if !h.is_empty() { return h } }
    // Instagram names an account's user name only in a search: search their name and take the entry that is this account.
    app.bridges.search(bridge, &who.name).await.map(|list| mine(&list)).unwrap_or_default()
}

/// Letters and digits only, lower case: "Dana K." and "dana_k" compare equal.
fn norm(s: &str) -> String { s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect() }

/// The text of the page's `<title>`, trimmed.
fn title_of(html: &str) -> String {
    let Some(at) = html.find("<title") else { return String::new() };
    let rest = &html[at..];
    let Some(open) = rest.find('>') else { return String::new() };
    let text = rest[open + 1..].split('<').next().unwrap_or_default();
    text.replace("&amp;", "&").replace("&#x27;", "'").replace("&quot;", "\"").split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_TITLE).collect()
}

/// What a site's answer means: Some(true) exists, Some(false) does not, None when the site would not say.
fn verdict(rule: Rule, status: u16, body: &str) -> Option<bool> {
    if matches!(status, 401 | 403 | 429) || status >= 500 { return None }
    match rule {
        Rule::Ask => None,
        Rule::Status => match status { 200 => Some(true), 400 | 404 | 406 | 410 => Some(false), _ => None },
        Rule::Has(mark) => (status == 200).then(|| body.contains(mark)).or((status == 404).then_some(false)),
        Rule::Lacks(mark) => (status == 200).then(|| !body.contains(mark)).or((status == 404).then_some(false)),
    }
}

async fn fetch(http: &reqwest::Client, url: &str) -> Result<(u16, String), String> {
    let mut res = http.get(url).header("Accept-Language", "en").send().await.map_err(|e| e.without_url().to_string())?;
    let status = res.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.without_url().to_string())? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() >= MAX_PAGE { break }
    }
    Ok((status, String::from_utf8_lossy(&bytes).into_owned()))
}

async fn ask_site(http: reqwest::Client, s: Site, handle: String, name: String) -> Hit {
    let url = s.page.replace("{}", &handle);
    let mut hit = Hit { site: s.key.into(), name: s.name.into(), handle: handle.clone(), url, state: "open".into(), title: String::new(), name_match: false };
    if matches!(s.rule, Rule::Ask) { return hit }
    let Ok((status, body)) = fetch(&http, &s.probe.replace("{}", &handle)).await else { return hit };
    match verdict(s.rule, status, &body) {
        Some(true) => {
            hit.state = "found".into();
            // The oEmbed answer names the author; a page names itself in its title.
            hit.title = serde_json::from_str::<serde_json::Value>(&body).ok().and_then(|v| v["author_name"].as_str().map(str::to_string)).unwrap_or_else(|| title_of(&body));
            let (n, t) = (norm(&name), norm(&hit.title));
            hit.name_match = n.chars().count() >= 3 && t.contains(&n);
        }
        Some(false) => hit.state = "none".into(),
        None => {}
    }
    hit
}

/// Instagram tells nothing to a stranger, but the owner's own connected account can search it.
async fn ask_instagram(app: &App, hit: &mut Hit, name: &str) {
    let Some(bridge) = app.bridges.find("ig") else { return };
    let Ok(found) = app.bridges.search(bridge, &hit.handle).await else { return };
    match found.iter().find(|v| crate::contacts::named(v, &hit.handle)) {
        Some(v) => {
            hit.state = "found".into();
            hit.title = v["name"].as_str().unwrap_or_default().chars().take(MAX_TITLE).collect();
            let (n, t) = (norm(name), norm(&hit.title));
            hit.name_match = n.chars().count() >= 3 && t.contains(&n);
        }
        None => hit.state = "none".into(),
    }
}

/// Maigret's name for a site as the server's own key ("Twitter" is "x").
fn site_key(name: &str) -> String { let k = norm(name); if k == "twitter" { "x".into() } else { k } }

/// Adds what Maigret found: a new site is a new hit, and a site the server could only offer to open becomes found.
/// A site the server asked itself keeps its own answer.
fn add_wide(hits: &mut Vec<Hit>, handle: &str, name: &str, found: Vec<crate::maigret::Found>) {
    for f in found {
        let key = site_key(&f.site);
        let name_match = { let (n, t) = (norm(name), norm(&f.title)); n.chars().count() >= 3 && t.contains(&n) };
        match hits.iter_mut().find(|h| h.handle == handle && h.site == key) {
            Some(h) if h.state == "open" => { h.state = "found".into(); h.title = f.title; h.name_match = name_match }
            Some(_) => {}
            None => hits.push(Hit { site: key, name: f.site, handle: handle.into(), url: f.url, state: "found".into(), title: f.title, name_match }),
        }
    }
}

const SUMMARY: &str = "You get a contact's name, the app they wrote from, and public accounts found under the same \
user name on other sites, each with the name its page shows. In at most three short plain sentences say which \
accounts most likely belong to the same person and why (the page shows the same name), and that the rest only share \
the user name. Say nothing that is not in the data, guess nothing about the person, and never call a match certain.";

async fn summarise(app: &App, who: &Who, hits: &[Hit]) -> String {
    let found: Vec<&Hit> = hits.iter().filter(|h| h.state == "found").collect();
    if found.is_empty() || who.ai_off { return String::new() }
    let conf = ai_model::load(app);
    if !conf.ready() { return String::new() }
    let list: Vec<String> = found.iter().take(25).map(|h| format!("- {} @{}: page shows \"{}\"{}", h.name, h.handle, h.title, if h.name_match { " (same name)" } else { "" })).collect();
    let ask = format!("Contact: {} (wrote from {})\nAccounts found:\n{}", who.name, who.pf, list.join("\n"));
    match emergency::ask_model(&conf, SUMMARY, &ask).await {
        Ok(t) => t.trim().chars().take(500).collect(),
        Err(e) => { tracing::warn!("lookup summary: {e}"); String::new() }
    }
}

/// Runs the look up for one chat and keeps it. `typed` is a user name from the owner; without one the app's own is used.
pub async fn run_lookup(app: &App, room: &str, typed: Option<&str>) -> Result<Option<Lookup>, String> {
    let who = app.store().who(room).map_err(|e| e.to_string())?;
    let Some(who) = who.filter(|w| !w.group) else { return Ok(None) };
    let handles = match typed { Some(h) => vec![h.to_string()], None => known_handles(app, &who).await };
    let http = reqwest::Client::builder().timeout(LIMIT).user_agent(AGENT).build().map_err(|e| e.to_string())?;
    let mut tasks = Vec::new();
    for h in &handles {
        // The app the user name came from is the account the owner already talks to.
        for s in SITES.iter().filter(|s| typed.is_some() || s.pf != who.pf) {
            tasks.push((s.key, tokio::spawn(ask_site(http.clone(), *s, h.clone(), who.name.clone()))));
        }
    }
    // Maigret's few hundred sites run next to the server's own short list.
    let wide: Vec<_> = handles.iter().map(|h| (h.clone(), tokio::spawn({ let h = h.clone(); async move { crate::maigret::run(&h).await } }))).collect();
    let mut hits = Vec::new();
    for (key, t) in tasks {
        let Ok(mut hit) = t.await else { continue };
        if key == "instagram" { ask_instagram(app, &mut hit, &who.name).await }
        hits.push(hit);
    }
    for (handle, t) in wide {
        match t.await {
            Ok(Ok(found)) => add_wide(&mut hits, &handle, &who.name, found),
            Ok(Err(e)) => tracing::warn!("lookup: {e}"),
            Err(e) => tracing::warn!("lookup: {e}"),
        }
    }
    // Found first (same name before the rest), then the ones to open by hand; sites with no such account last.
    hits.sort_by_key(|h| match (h.state.as_str(), h.name_match) { ("found", true) => 0, ("found", false) => 1, ("open", _) => 2, _ => 3 });
    let summary = summarise(app, &who, &hits).await;
    let l = Lookup { handles, hits, summary, ts: when::now_ms() };
    app.store().save_lookup(room, &l).map_err(|e| e.to_string())?;
    Ok(Some(l))
}

/* ---------- The owner API ---------- */

#[derive(Serialize)]
struct View { lookup: Option<Lookup>, links: Vec<Link> }

fn room_of(app: &App, id: &str) -> Res<String> {
    if !app.store().has_room(id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    app.store().room_on(id, None).map_err(internal)
}

fn view(app: &App, room: &str) -> Res<Json<View>> {
    let store = app.store();
    Ok(Json(View { lookup: store.saved_lookup(room).map_err(internal)?, links: store.links(room).map_err(internal)? }))
}

async fn get_lookup(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<Json<View>> { view(&app, &room_of(&app, &id)?) }

#[derive(Deserialize, Default)]
struct RunBody { handle: Option<String> }

/// `POST /v1/chats/{id}/lookup {handle?}`: looks again, with the user name given or the one their app knows.
async fn post_lookup(State(app): State<Arc<App>>, Path(id): Path<String>, body: Option<Json<RunBody>>) -> Res<Json<View>> {
    let room = room_of(&app, &id)?;
    let typed = match body.and_then(|b| b.0.handle).filter(|h| !h.trim().is_empty()) {
        Some(h) => Some(clean_handle(&h).ok_or_else(|| bad("A user name has 3 to 40 letters, digits, dots, dashes or underscores"))?),
        None => None,
    };
    run_lookup(&app, &room, typed.as_deref()).await.map_err(internal)?.ok_or_else(|| bad("Look up works for one person, not for a group"))?;
    view(&app, &room)
}

#[derive(Deserialize)]
struct LinkBody { url: String }

/// `POST /v1/chats/{id}/lookup/links {url}`: links an account the last look up found. Only its own results can be linked.
async fn link(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<LinkBody>) -> Res<Json<View>> {
    let room = room_of(&app, &id)?;
    let saved = app.store().saved_lookup(&room).map_err(internal)?;
    let hit = saved.and_then(|l| l.hits.into_iter().find(|h| h.url == b.url && h.state != "none")).ok_or_else(|| bad("Look them up again first"))?;
    app.store().add_link(&room, &Link { site: hit.name, handle: hit.handle, url: hit.url, title: hit.title }, when::now_ms()).map_err(internal)?;
    view(&app, &room)
}

async fn unlink(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<LinkBody>) -> Res<Json<View>> {
    let room = room_of(&app, &id)?;
    app.store().remove_link(&room, &b.url).map_err(internal)?;
    view(&app, &room)
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/chats/{id}/lookup", get(get_lookup).post(post_lookup))
        .route("/v1/chats/{id}/lookup/links", post(link).delete(unlink))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_user_name_cannot_carry_an_address() {
        assert_eq!(clean_handle(" @Some.Name_1 ").as_deref(), Some("some.name_1"));
        for bad in ["ab", "--help", "a/b/c", "evil.com/x?y", "a b c", "x@y.z", "..%2f..", &"a".repeat(41)] { assert_eq!(clean_handle(bad), None, "{bad}") }
    }

    #[test]
    fn takes_user_names_and_leaves_phone_numbers() {
        let ids = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(handles_in(&ids(&["instagram:Some.Name", "tel:+972501234567"])), vec!["some.name"]);
        assert!(handles_in(&ids(&["tel:+972501234567", "mailto:a@b.co"])).is_empty());
        assert!(handles_in(&ids(&["whatsapp:972501234567"])).is_empty(), "a number is not a user name");
    }

    #[test]
    fn reads_each_kind_of_answer() {
        assert_eq!(verdict(Rule::Status, 200, ""), Some(true));
        assert_eq!(verdict(Rule::Status, 404, ""), Some(false));
        assert_eq!(verdict(Rule::Status, 400, ""), Some(false));
        assert_eq!(verdict(Rule::Status, 429, ""), None, "a refusal says nothing");
        assert_eq!(verdict(Rule::Status, 302, ""), None);
        assert_eq!(verdict(Rule::Has("tgme_page_title"), 200, "<div class=\"tgme_page_title\">"), Some(true));
        assert_eq!(verdict(Rule::Has("tgme_page_title"), 200, "<div>"), Some(false));
        assert_eq!(verdict(Rule::Lacks("could not be found"), 200, "The specified profile could not be found."), Some(false));
        assert_eq!(verdict(Rule::Lacks("could not be found"), 200, "<title>Steam Community :: dana"), Some(true));
        assert_eq!(verdict(Rule::Ask, 200, "anything"), None);
    }

    #[test]
    fn reads_a_page_title_and_compares_names() {
        assert_eq!(title_of("<html><head><title data-x=\"1\">\n Dana K. (@dana_k) / X </title>"), "Dana K. (@dana_k) / X");
        assert_eq!(title_of("no title here"), "");
        assert!(norm("Dana K. (@dana_k) / X").contains(&norm("Dana K")));
        assert!(!norm("Someone Else").contains(&norm("Dana K")));
    }

    #[test]
    fn keeps_a_result_and_links_only_what_it_found() {
        let s = Store::open(":memory:").unwrap();
        let hit = |state: &str| Hit { site: "x".into(), name: "X".into(), handle: "dana_k".into(), url: "https://x.com/dana_k".into(), state: state.into(), title: "Dana K".into(), name_match: true };
        assert!(!s.has_lookup("!a").unwrap());
        s.save_lookup("!a", &Lookup { handles: vec!["dana_k".into()], hits: vec![hit("found")], summary: String::new(), ts: 5 }).unwrap();
        assert!(s.has_lookup("!a").unwrap());
        assert_eq!(s.saved_lookup("!a").unwrap().unwrap().hits, vec![hit("found")]);
        s.add_link("!a", &Link { site: "X".into(), handle: "dana_k".into(), url: "https://x.com/dana_k".into(), title: "Dana K".into() }, 1).unwrap();
        assert_eq!(s.links("!a").unwrap().len(), 1);
        assert!(s.links("!b").unwrap().is_empty());
        assert!(s.remove_link("!a", "https://x.com/dana_k").unwrap());
        assert!(s.links("!a").unwrap().is_empty());
    }

    #[test]
    fn a_wider_search_adds_sites_and_fills_the_ones_that_would_not_say() {
        let hit = |site: &str, state: &str| Hit { site: site.into(), name: site.into(), handle: "dana_k".into(), url: format!("https://{site}.example/dana_k"), state: state.into(), title: String::new(), name_match: false };
        let f = |site: &str, title: &str| crate::maigret::Found { site: site.into(), url: format!("https://m.example/{site}"), title: title.into() };
        let mut hits = vec![hit("x", "none"), hit("reddit", "open")];
        add_wide(&mut hits, "dana_k", "Dana K", vec![f("Twitter", "Dana K"), f("Reddit", "dana_k"), f("Medium", "Dana K.")]);
        assert_eq!(hits.len(), 3);
        assert_eq!(hits[0].state, "none", "the server's own answer stays");
        assert_eq!((hits[1].state.as_str(), hits[1].url.as_str()), ("found", "https://reddit.example/dana_k"));
        assert_eq!((hits[2].name.as_str(), hits[2].name_match), ("Medium", true));
    }

    #[test]
    fn every_site_address_takes_the_name_and_nothing_else() {
        for s in SITES {
            assert!(s.page.starts_with("https://") && s.page.matches("{}").count() == 1, "{}", s.key);
            assert!(s.probe.starts_with("https://") && s.probe.contains("{}"), "{}", s.key);
        }
    }
}
