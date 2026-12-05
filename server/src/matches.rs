//! "Same person?" Chats from different apps never combine (merge.rs), so social-core looks for accounts on
//! different apps that are probably one person and asks the owner on Home. Three signals: the same name
//! (letters and digits only, any case), the same profile photo (a difference hash of a small thumbnail, so a
//! re-compressed copy still matches) and the AI model from Settings > AI, which reads only the contact names
//! (never messages; chats with AI off are left out) and catches names written differently (Alexey / Алексей,
//! a nickname, a first name with or without the surname). "Same person" links the two accounts on the contact
//! card; "Not the same" is remembered, so a pair is asked once.

use crate::App;
use crate::api::{Res, internal};
use crate::store::{R, Store};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::Digest;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS match_asks(id INTEGER PRIMARY KEY, a TEXT NOT NULL, b TEXT NOT NULL,
  reason TEXT NOT NULL, state INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL, UNIQUE(a, b));
CREATE TABLE IF NOT EXISTS photo_hash(mxc TEXT PRIMARY KEY, hash INTEGER);";

const FIRST: Duration = Duration::from_secs(90);
const TICK: Duration = Duration::from_secs(600);
/// Photos fetched per tick, so a first run over many chats does not flood Matrix.
const PHOTOS_PER_TICK: usize = 40;
/// Bits two photo hashes may differ by and still count as the same photo.
const PHOTO_BITS: u32 = 6;
/// A photo shared by this many accounts is an app's placeholder, not a person's.
const PLACEHOLDER: usize = 3;
const MIN_NAME: usize = 3;
/// Accounts the AI sees at most (newest chats first).
const AI_MAX: usize = 200;
const MAX_WHY: usize = 120;
const ASK: i64 = 0;
const SAME: i64 = 1;
const NOT_SAME: i64 = 2;

const SYSTEM: &str = "You help the owner find contacts who are the same person on two different messaging apps. \
You get a numbered list: number, app, display name. Find pairs ON DIFFERENT APPS that are very probably the same \
person: the same name in another alphabet or transliteration (Alexey / Алексей / אלכסיי), a nickname and the full \
name (Sasha / Alexander), a first name with and without the surname, a username that spells the name. Do not pair \
people who only share a common first name when one of them has a different surname. Be careful: a wrong pair costs \
more than a missed one. Answer with JSON only: {\"pairs\": [{\"a\": <number>, \"b\": <number>, \"why\": \"<a few \
words in English>\"}]}, or {\"pairs\": []}.";

/// A one-to-one chat's other person.
#[derive(Debug, Clone)]
struct Peer { user: String, pf: String, name: String, photo: Option<String>, ai_off: bool }

impl Store {
    /// Everyone with a visible one-to-one chat (no bridge bots), newest chat first.
    fn match_peers(&self) -> R<Vec<Peer>> {
        let rows = self.0.prepare("SELECT peer, pf, name, photo, ai_off FROM rooms
            WHERE grp=0 AND hidden=0 AND peer IS NOT NULL ORDER BY last_ts DESC")?
            .query_map([], |r| Ok(Peer { user: r.get(0)?, pf: r.get(1)?, name: r.get(2)?, photo: r.get(3)?, ai_off: r.get(4)? }))?
            .collect::<R<Vec<_>>>()?;
        Ok(rows.into_iter().filter(|p| !p.user.split(':').next().unwrap_or_default().ends_with("bot")).collect())
    }

    fn same_person(&self, a: &str, b: &str) -> R<bool> {
        let p = |u: &str| self.0.query_row("SELECT person FROM accounts WHERE user=?1", [u], |r| r.get::<_, i64>(0)).optional();
        Ok(matches!((p(a)?, p(b)?), (Some(x), Some(y)) if x == y))
    }

    /// Asks about a pair once (whatever the order); false when it was asked before or is already one person.
    fn add_ask(&self, a: &str, b: &str, reason: &str, now: i64) -> R<bool> {
        let (a, b) = if a < b { (a, b) } else { (b, a) };
        if a == b || self.same_person(a, b)? { return Ok(false) }
        Ok(self.0.execute("INSERT OR IGNORE INTO match_asks(a, b, reason, ts) VALUES(?1, ?2, ?3, ?4)", params![a, b, reason, now])? > 0)
    }

    fn open_asks(&self) -> R<Vec<(i64, String, String, String)>> {
        self.0.prepare("SELECT id, a, b, reason FROM match_asks WHERE state=?1 ORDER BY ts DESC")?
            .query_map([ASK], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect()
    }

    /// Answers an open ask; false when there is no such open ask.
    fn answer_ask(&self, id: i64, same: bool) -> R<bool> {
        let pair: Option<(String, String)> = self.0.query_row("SELECT a, b FROM match_asks WHERE id=?1 AND state=?2",
            params![id, ASK], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let Some((a, b)) = pair else { return Ok(false) };
        if same { self.link(&a, &b)? }
        self.0.execute("UPDATE match_asks SET state=?2 WHERE id=?1", params![id, if same { SAME } else { NOT_SAME }])?;
        Ok(true)
    }

    fn photo_hashes(&self) -> R<HashMap<String, Option<i64>>> {
        self.0.prepare("SELECT mxc, hash FROM photo_hash")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
    }

    fn set_photo_hash(&self, mxc: &str, hash: Option<u64>) -> R<()> {
        self.0.execute("INSERT OR REPLACE INTO photo_hash(mxc, hash) VALUES(?1, ?2)", params![mxc, hash.map(|h| h as i64)]).map(|_| ())
    }
}

/// The name reduced to lower-case letters and digits, words kept apart by one space.
fn norm(name: &str) -> String {
    name.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// A 64-bit difference hash: each bit says whether a pixel of a 9x8 grey thumbnail is brighter than its right neighbour.
fn dhash(bytes: &[u8]) -> Option<u64> {
    let img = image::load_from_memory(bytes).ok()?.grayscale().resize_exact(9, 8, image::imageops::FilterType::Triangle).to_luma8();
    let mut h = 0u64;
    for y in 0..8 { for x in 0..8 { h = (h << 1) | u64::from(img.get_pixel(x, y)[0] > img.get_pixel(x + 1, y)[0]) } }
    Some(h)
}

/// Pairs on different apps with the same name or the same photo, each with its reason.
fn rule_pairs(peers: &[Peer], hashes: &HashMap<String, Option<i64>>) -> Vec<(usize, usize, &'static str)> {
    let hash = |p: &Peer| p.photo.as_ref().and_then(|m| hashes.get(m).copied().flatten()).map(|h| h as u64);
    let mut uses: HashMap<u64, usize> = HashMap::new();
    for p in peers { if let Some(h) = hash(p) { *uses.entry(h).or_default() += 1 } }
    let mut out = Vec::new();
    for i in 0..peers.len() {
        for j in i + 1..peers.len() {
            let (a, b) = (&peers[i], &peers[j]);
            if a.pf == b.pf { continue }
            let (na, nb) = (norm(&a.name), norm(&b.name));
            if na.chars().count() >= MIN_NAME && na == nb { out.push((i, j, "Same name")); continue }
            if let (Some(x), Some(y)) = (hash(a), hash(b)) {
                if (x ^ y).count_ones() <= PHOTO_BITS && uses[&x] < PLACEHOLDER && uses[&y] < PLACEHOLDER { out.push((i, j, "Same profile photo")) }
            }
        }
    }
    out
}

/// Fetches and hashes the photos not seen yet (a failed one is remembered as None and not fetched again).
async fn hash_photos(app: &App, peers: &[Peer]) {
    let known = match app.store().photo_hashes() { Ok(k) => k, Err(e) => return tracing::error!("photo hashes: {e}") };
    let todo: Vec<String> = peers.iter().filter_map(|p| p.photo.clone()).filter(|m| !known.contains_key(m))
        .collect::<std::collections::BTreeSet<_>>().into_iter().take(PHOTOS_PER_TICK).collect();
    for mxc in todo {
        let Some((server, id)) = mxc.strip_prefix("mxc://").and_then(|r| r.split_once('/')) else { continue };
        let hash = match app.mx.media(server, id, Some((64, 64)), None).await {
            Ok(res) if res.status().is_success() => res.bytes().await.ok().and_then(|b| dhash(&b)),
            _ => None,
        };
        if let Err(e) = app.store().set_photo_hash(&mxc, hash) { tracing::warn!("photo hash: {e}") }
    }
}

/// Asks the AI model about the names once each time the list of contacts changes.
async fn ai_pairs(app: &App, peers: &[Peer]) -> Vec<(usize, usize, String)> {
    let conf = crate::ai_model::load(app);
    if conf.missing_key() || conf.model.trim().is_empty() || conf.url.is_empty() { return vec![] }
    let shown: Vec<usize> = (0..peers.len()).filter(|&i| !peers[i].ai_off).take(AI_MAX).collect();
    let list: String = shown.iter().enumerate()
        .map(|(n, &i)| format!("{n}. {} | {}\n", crate::block::app_name(&peers[i].pf), peers[i].name)).collect();
    let sig = format!("{:x}", sha2::Sha256::digest(list.as_bytes()));
    if app.store().get("match_ai_sig").ok().flatten().as_deref() == Some(sig.as_str()) { return vec![] }
    let text = match crate::emergency::ask_model(&conf, SYSTEM, &list).await {
        Ok(t) => t,
        Err(e) => { tracing::warn!("same-person check: {e}"); return vec![] } // tried again next tick
    };
    if let Err(e) = app.store().set("match_ai_sig", &sig) { tracing::warn!("same-person check: {e}") }
    parse_pairs(&text, shown.len()).into_iter().map(|(a, b, why)| (shown[a], shown[b], why))
        .filter(|(a, b, _)| peers[*a].pf != peers[*b].pf).collect()
}

/// The model's pairs, leniently: numbers in range, distinct, with a short reason.
fn parse_pairs(text: &str, n: usize) -> Vec<(usize, usize, String)> {
    let Some(v) = crate::emergency::first_object(text).and_then(|o| serde_json::from_str::<Value>(o).ok()) else { return vec![] };
    let num = |x: &Value| x.as_u64().or_else(|| x.as_str().and_then(|s| s.trim().parse().ok())).map(|n| n as usize).filter(|&k| k < n);
    v["pairs"].as_array().map(|ps| ps.iter().filter_map(|p| {
        let (a, b) = (num(&p["a"])?, num(&p["b"])?);
        let why: String = p["why"].as_str().unwrap_or("Names look alike").chars().take(MAX_WHY).collect();
        (a != b).then_some((a, b, why))
    }).collect()).unwrap_or_default()
}

/// One look for new pairs: photos, then the name and photo rules, then the AI.
async fn look(app: &App) {
    let peers = match app.store().match_peers() { Ok(p) => p, Err(e) => return tracing::error!("same-person check: {e}") };
    if peers.len() < 2 { return }
    hash_photos(app, &peers).await;
    let now = crate::when::now_ms();
    let mut n = {
        let store = app.store();
        let hashes = store.photo_hashes().unwrap_or_default();
        rule_pairs(&peers, &hashes).into_iter()
            .filter(|(a, b, why)| store.add_ask(&peers[*a].user, &peers[*b].user, why, now).unwrap_or(false)).count()
    };
    let ai = ai_pairs(app, &peers).await;
    {
        let store = app.store();
        n += ai.iter().filter(|(a, b, why)| store.add_ask(&peers[*a].user, &peers[*b].user, &format!("AI: {why}"), now).unwrap_or(false)).count();
    }
    if n > 0 { tracing::info!("same-person check: {n} new question(s)") }
}

/// Looks for new same-person pairs every few minutes.
pub async fn run(app: Arc<App>) {
    tokio::time::sleep(FIRST).await;
    loop {
        look(&app).await;
        tokio::time::sleep(TICK).await;
    }
}

#[derive(Serialize)]
struct Side { chat: String, name: String, pf: String, photo: Option<String> }

#[derive(Serialize)]
struct MatchAsk { id: i64, a: Side, b: Side, reason: String }

#[derive(Deserialize)]
struct Answer { same: bool }

/// `GET /v1/matches`: open questions whose two chats are both still there.
async fn list(State(app): State<Arc<App>>) -> Res<Json<Vec<MatchAsk>>> {
    let store = app.store();
    let side = |user: &str| -> R<Option<Side>> {
        let row: Option<(String, String, String, Option<String>)> = store.0.query_row(
            "SELECT id, name, pf, photo FROM rooms WHERE peer=?1 AND grp=0 AND hidden=0 ORDER BY last_ts DESC LIMIT 1",
            [user], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).optional()?;
        Ok(row.map(|(chat, name, pf, photo)| Side { chat, name, pf, photo: photo.and_then(|p| app.signer.path(&p, Some((96, 96)))) }))
    };
    let mut out = Vec::new();
    for (id, a, b, reason) in store.open_asks().map_err(internal)? {
        if let (Some(a), Some(b)) = (side(&a).map_err(internal)?, side(&b).map_err(internal)?) { out.push(MatchAsk { id, a, b, reason }) }
    }
    Ok(Json(out))
}

/// `POST /v1/matches/{id}` `{same}`: same links the two accounts on the contact card; either way it is not asked again.
async fn answer(State(app): State<Arc<App>>, Path(id): Path<i64>, Json(b): Json<Answer>) -> Res<StatusCode> {
    let done = app.store().answer_ask(id, b.same).map_err(internal)?;
    if done { Ok(StatusCode::NO_CONTENT) } else { Err((StatusCode::NOT_FOUND, "No such question".into())) }
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/matches", get(list)).route("/v1/matches/{id}", post(answer))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn peer(user: &str, pf: &str, name: &str, photo: Option<&str>) -> Peer {
        Peer { user: user.into(), pf: pf.into(), name: name.into(), photo: photo.map(str::to_string), ai_off: false }
    }

    #[test]
    fn pairs_same_names_and_photos_across_apps_only() {
        let peers = vec![
            peer("@wa1", "wa", "Maya Cohen 🌸", Some("mxc://h/1")), peer("@ig1", "ig", "maya  cohen", None),
            peer("@wa2", "wa", "Maya Cohen", None), // same app as @wa1: never asked
            peer("@tg1", "tg", "Dan", Some("mxc://h/2")), peer("@ig2", "ig", "danny.k", Some("mxc://h/3")),
            peer("@x1", "wa", "A", Some("mxc://h/p")), peer("@x2", "ig", "B", Some("mxc://h/p2")), peer("@x3", "tg", "C", Some("mxc://h/p3")),
        ];
        let hashes: HashMap<String, Option<i64>> = [("mxc://h/1", Some(1)), ("mxc://h/2", Some(0b1010)), ("mxc://h/3", Some(0b1011)),
            ("mxc://h/p", Some(99)), ("mxc://h/p2", Some(99)), ("mxc://h/p3", Some(99))]
            .into_iter().map(|(k, v)| (k.to_string(), v)).collect();
        let got: Vec<(&str, &str, &str)> = rule_pairs(&peers, &hashes).into_iter()
            .map(|(a, b, r)| (peers[a].user.as_str(), peers[b].user.as_str(), r)).collect();
        assert!(got.contains(&("@wa1", "@ig1", "Same name")));
        assert!(got.contains(&("@ig1", "@wa2", "Same name")));
        assert!(got.contains(&("@tg1", "@ig2", "Same profile photo")));
        assert!(!got.iter().any(|(a, b, _)| (*a, *b) == ("@wa1", "@wa2")), "same app");
        assert!(!got.iter().any(|(a, _, _)| a.starts_with("@x")), "a placeholder photo shared by 3 is no match");
    }

    #[test]
    fn asks_once_and_links_on_same() {
        let s = Store::open(":memory:").unwrap();
        assert!(s.add_ask("@b", "@a", "Same name", 1).unwrap());
        assert!(!s.add_ask("@a", "@b", "Same name", 2).unwrap(), "either order is one pair");
        let (id, a, b, _) = s.open_asks().unwrap().remove(0);
        assert_eq!((a.as_str(), b.as_str()), ("@a", "@b"));
        assert!(s.answer_ask(id, true).unwrap());
        assert!(s.same_person("@a", "@b").unwrap());
        assert!(s.open_asks().unwrap().is_empty() && !s.answer_ask(id, false).unwrap());
        assert!(s.add_ask("@c", "@d", "x", 3).unwrap());
        let id2 = s.open_asks().unwrap()[0].0;
        s.answer_ask(id2, false).unwrap();
        assert!(!s.same_person("@c", "@d").unwrap() && !s.add_ask("@d", "@c", "x", 4).unwrap(), "not the same is remembered");
    }

    #[test]
    fn reads_model_pairs_leniently() {
        let p = parse_pairs("Sure: {\"pairs\": [{\"a\": 0, \"b\": \"2\", \"why\": \"Alexey / Алексей\"}, {\"a\": 1, \"b\": 1}, {\"a\": 0, \"b\": 9}]}", 3);
        assert_eq!(p, vec![(0, 2, "Alexey / Алексей".to_string())]);
        assert!(parse_pairs("nothing", 3).is_empty());
        assert_eq!(norm("  Ma'ya_COHEN 🌸 "), "ma ya cohen");
    }

    #[test]
    fn hashes_a_photo_and_its_recompressed_copy_alike() {
        let img = image::RgbImage::from_fn(64, 64, |x, y| image::Rgb([(x * 4) as u8, (y * 4) as u8, 128]));
        let enc = |q: u8| { let mut v = Vec::new(); image::codecs::jpeg::JpegEncoder::new_with_quality(&mut v, q).encode_image(&img).unwrap(); v };
        let (a, b) = (dhash(&enc(95)).unwrap(), dhash(&enc(40)).unwrap());
        assert!((a ^ b).count_ones() <= PHOTO_BITS);
        assert!(dhash(b"not an image").is_none());
    }
}
