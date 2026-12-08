//! "Typing…" shown to the other person. Three sources: the owner really writing (live, only while they
//! appear online), a show the owner starts by hand, and a show that plays before a scheduled message.
//! A show can run steady, or start and stop the way someone does who writes, deletes and writes again.

use crate::api::{Res, bad, internal};
use crate::{App, when};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Longest show, in seconds.
pub const MAX_SECS: u32 = 15 * 60;
/// A platform drops "typing" by itself after a while, so a show says it again this often.
const REFRESH: Duration = Duration::from_secs(10);
/// A show before a scheduled message keeps typing this long past the due time, until the message is out.
const TAIL_SECS: u32 = 25;
/// Shows shorter than this stay steady: there is no room for a believable pause.
const MIN_REWRITE_SECS: u32 = 40;
/// Plans whose message never went out are dropped this long after their time.
const STALE_MS: i64 = 10 * 60 * 1000;
const PLANS: &str = "sched_typing";

static SEQ: AtomicU64 = AtomicU64::new(1);

struct Show { n: u64, sid: Option<String>, until: i64, task: tokio::task::JoinHandle<()> }

/// The shows running now, by room.
#[derive(Default)]
pub struct Shows(Mutex<HashMap<String, Show>>);

impl Shows {
    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<String, Show>> { self.0.lock().unwrap_or_else(|p| p.into_inner()) }
    pub fn running(&self, room: &str) -> bool { self.map().contains_key(room) }
    fn until(&self, room: &str) -> Option<i64> { self.map().get(room).map(|s| s.until) }
    fn has_sid(&self, sid: &str) -> bool { self.map().values().any(|s| s.sid.as_deref() == Some(sid)) }
    /// Ends the room's show; true when there was one.
    fn take(&self, room: &str) -> bool {
        match self.map().remove(room) { Some(s) => { s.task.abort(); true } None => false }
    }
    fn finished(&self, room: &str, n: u64) {
        let mut m = self.map();
        if m.get(room).is_some_and(|s| s.n == n) { m.remove(room); }
    }
}

/// The stretches of a show: (typing on?, seconds). Always starts and ends with typing on, and the
/// seconds add up to `secs`. `rewrite` adds pauses; `seed` makes two shows differ.
pub fn pattern(secs: u32, rewrite: bool, seed: u64) -> Vec<(bool, u32)> {
    if !rewrite || secs < MIN_REWRITE_SECS { return vec![(true, secs)] }
    let mut x = seed | 1;
    let mut pick = |lo: u32, hi: u32| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; lo + (x % u64::from(hi - lo + 1)) as u32 };
    let (mut out, mut left, mut pauses) = (Vec::new(), secs, 0u32);
    loop {
        let on = pick(12, 40);
        // Every third pause of a long show is a long one: stopped, thinking it over.
        let off = if secs >= 180 && pauses % 3 == 2 { pick(15, 30) } else { pick(4, 12) };
        if left < on + off + 15 { break }
        out.push((true, on));
        out.push((false, off));
        left -= on + off;
        pauses += 1;
    }
    out.push((true, left));
    out
}

/// A show with the pauses the owner drew: typing stops inside each `[from, to)` (seconds from the start).
/// Pauses are sorted, cut to the show and joined where they touch; the show always starts and ends typing.
pub fn with_pauses(secs: u32, pauses: &[[u32; 2]]) -> Vec<(bool, u32)> {
    let last = secs.saturating_sub(1);
    let mut ps: Vec<(u32, u32)> = pauses.iter().map(|p| (p[0].max(1), p[1].min(last))).filter(|p| p.0 < p.1).collect();
    ps.sort_unstable();
    let (mut out, mut at) = (Vec::new(), 0u32);
    for (a, b) in ps {
        if a <= at { // touches the pause before it: that one grows
            if b > at { if let Some((false, n)) = out.last_mut() { *n += b - at; at = b } }
            continue;
        }
        out.push((true, a - at));
        out.push((false, b - a));
        at = b;
    }
    out.push((true, secs - at));
    out
}

/// Drops the first `gone` seconds of a show (it starts late, after a restart).
fn skip(steps: Vec<(bool, u32)>, mut gone: u32) -> Vec<(bool, u32)> {
    steps.into_iter().filter_map(|(on, n)| {
        let cut = gone.min(n);
        gone -= cut;
        (n > cut).then_some((on, n - cut))
    }).collect()
}

async fn play(app: Arc<App>, room: String, steps: Vec<(bool, u32)>, n: u64) {
    for (on, secs) in steps {
        if !on { app.bridges.forward_typing(&room, false).await; tokio::time::sleep(Duration::from_secs(secs.into())).await; continue }
        let end = tokio::time::Instant::now() + Duration::from_secs(secs.into());
        app.bridges.forward_typing(&room, true).await;
        loop {
            let now = tokio::time::Instant::now();
            if now >= end { break }
            tokio::time::sleep(REFRESH.min(end - now)).await;
            if tokio::time::Instant::now() >= end { break }
            // The bridge passes on changes only, so saying it again is "stopped" and "typing" back to back.
            app.bridges.forward_typing(&room, false).await;
            app.bridges.forward_typing(&room, true).await;
        }
    }
    app.bridges.forward_typing(&room, false).await;
    app.typing.finished(&room, n);
}

/// Starts a show in a room, replacing one that runs there.
fn start(app: &Arc<App>, room: &str, steps: Vec<(bool, u32)>, sid: Option<String>) -> i64 {
    let total: u32 = steps.iter().map(|s| s.1).sum();
    let until = when::now_ms() + i64::from(total) * 1000;
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let task = tokio::spawn(play(app.clone(), room.to_string(), steps, n));
    if let Some(old) = app.typing.map().insert(room.to_string(), Show { n, sid, until, task }) { old.task.abort() }
    until
}

/* ---------- Before a scheduled message ---------- */

/// What the owner asked for with a scheduled message.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
pub struct Ask {
    pub secs: u32,
    #[serde(default)] pub rewrite: bool,
    /// Stretches with no typing, `[from, to]` in seconds from the start. When given, `rewrite` is not used.
    #[serde(default)] pub pauses: Vec<[u32; 2]>,
}
const MAX_PAUSES: usize = 30;

impl Ask {
    pub fn check(self) -> Res<Self> {
        if self.secs == 0 || self.secs > MAX_SECS { return Err(bad("Typing can show for up to 15 minutes")) }
        if self.pauses.len() > MAX_PAUSES || self.pauses.iter().any(|p| p[0] >= p[1] || p[1] > self.secs) { return Err(bad("A pause must lie inside the typing time")) }
        Ok(self)
    }
}

#[derive(Deserialize, Serialize, Clone)]
struct Plan { room: String, due: i64, secs: u32, rewrite: bool, #[serde(default)] pauses: Vec<[u32; 2]> }

fn plans(app: &App) -> HashMap<String, Plan> {
    app.store().get(PLANS).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}
fn save(app: &App, p: &HashMap<String, Plan>) {
    let text = serde_json::to_string(p).unwrap_or_else(|_| "{}".into());
    if let Err(e) = app.store().set(PLANS, &text) { tracing::error!("typing plans: {e}") }
}

/// Remembers the show that goes before scheduled message `sid`.
pub fn plan(app: &App, sid: &str, room: &str, due: i64, ask: Ask) {
    let mut p = plans(app);
    p.insert(sid.into(), Plan { room: room.into(), due, secs: ask.secs, rewrite: ask.rewrite, pauses: ask.pauses });
    save(app, &p);
}

/// How long the show before scheduled message `sid` runs; 0 when it has none.
pub fn secs_of(app: &App, sid: &str) -> u32 { plans(app).get(sid).map_or(0, |p| p.secs) }

/// The scheduled message got a new time (a waiting message whose moment came).
pub fn move_due(app: &App, sid: &str, due: i64) {
    let mut p = plans(app);
    if let Some(plan) = p.get_mut(sid) { plan.due = due; save(app, &p) }
}

/// The scheduled message went out or was cancelled: its plan goes, and its show stops.
pub async fn forget(app: &App, sid: &str) {
    let mut p = plans(app);
    let Some(plan) = p.remove(sid) else { return };
    save(app, &p);
    let own = app.typing.map().get(&plan.room).is_some_and(|s| s.sid.as_deref() == Some(sid));
    if own && app.typing.take(&plan.room) { app.bridges.forward_typing(&plan.room, false).await }
}

/// Called on every scheduler tick: starts the shows whose time has come. After a restart a show picks
/// up with the time that is left.
pub fn tick(app: &Arc<App>) {
    let all = plans(app);
    if all.is_empty() { return }
    let now = when::now_ms();
    let mut keep = all.clone();
    for (sid, p) in &all {
        if now > p.due + STALE_MS { keep.remove(sid); continue }
        if now < p.due - i64::from(p.secs) * 1000 || app.typing.has_sid(sid) { continue }
        let left = u32::try_from(((p.due - now) / 1000).max(0)).unwrap_or(0);
        let mut steps = if p.pauses.is_empty() { pattern(left, p.rewrite, p.due as u64 ^ sid.len() as u64) }
            else { skip(with_pauses(p.secs, &p.pauses), p.secs.saturating_sub(left)) };
        match steps.last_mut() { Some(last) if last.0 => last.1 += TAIL_SECS, _ => steps.push((true, TAIL_SECS)) }
        start(app, &p.room, steps, Some(sid.clone()));
    }
    if keep.len() != all.len() { save(app, &keep) }
}

/* ---------- The owner API ---------- */

#[derive(Deserialize)]
struct LiveBody { on: bool }

fn offline(app: &App) -> bool {
    app.store().get("modes").ok().flatten().and_then(|s| serde_json::from_str::<crate::model::Modes>(&s).ok()).is_some_and(|m| m.offline)
}

fn room_of(app: &App, id: &str) -> Res<String> {
    if !app.store().has_room(id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    app.store().room_on(id, None).map_err(internal)
}

/// The owner is writing (or stopped). Nothing goes out while they appear offline, and a running show
/// is left alone.
async fn live(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<LiveBody>) -> Res<StatusCode> {
    let room = room_of(&app, &id)?;
    if app.typing.running(&room) || offline(&app) { return Ok(StatusCode::NO_CONTENT) }
    // The bridge passes on changes only: "typing" said again is "stopped" then "typing".
    app.bridges.forward_typing(&room, false).await;
    if b.on { app.bridges.forward_typing(&room, true).await }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
struct ShowState { until: Option<i64> }

async fn show(State(app): State<Arc<App>>, Path(id): Path<String>, Json(b): Json<Ask>) -> Res<Json<ShowState>> {
    let room = room_of(&app, &id)?;
    let ask = b.check()?;
    let steps = if ask.pauses.is_empty() { pattern(ask.secs, ask.rewrite, when::now_ms() as u64) } else { with_pauses(ask.secs, &ask.pauses) };
    let until = start(&app, &room, steps, None);
    Ok(Json(ShowState { until: Some(until) }))
}

async fn show_state(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<Json<ShowState>> {
    let room = room_of(&app, &id)?;
    Ok(Json(ShowState { until: app.typing.until(&room) }))
}

async fn stop(State(app): State<Arc<App>>, Path(id): Path<String>) -> Res<Json<ShowState>> {
    let room = room_of(&app, &id)?;
    if app.typing.take(&room) { app.bridges.forward_typing(&room, false).await }
    Ok(Json(ShowState { until: None }))
}

/* ---------- Automatic: a plan worked out from the message ---------- */

const SUGGEST: &str = "Someone is about to send this chat message. Decide how long a real person would spend writing it and how much they would stop and start (delete, think, write again). A quick casual line takes 5 to 20 seconds with no stops. A normal message takes about half a second per character. Heavy messages (an apology, a confession, bad news, a breakup, asking for something hard) take much longer than their length, up to 10 minutes, with many stops. The message can be in any language. Answer with JSON only: {\"secs\": <5 to 900>, \"stops\": <0 none, 1 a few, 2 some, 3 many>, \"why\": \"<at most 8 plain English words, like: An apology, written slowly>\"}";
const MAX_SUGGEST_TEXT: usize = 2000;

/// How long writing a text takes when no model can say: about half a second a character.
fn plain_secs(text: &str) -> u32 { (8 + text.chars().count() as u32 / 2).clamp(8, 600) }

/// Pauses for a show: `stops` 0 none … 3 many. Each lies inside the show with typing around it.
pub fn spread(secs: u32, stops: u32, seed: u64) -> Vec<[u32; 2]> {
    if stops == 0 || secs < 12 { return Vec::new() }
    let mut x = seed | 1;
    let mut pick = |lo: u32, hi: u32| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; lo + (x % u64::from(hi - lo + 1)) as u32 };
    // The gap between pauses: shorter with more stops, and never so short that a long show has too many.
    let gap = [22u32, 14, 9][(stops.min(3) - 1) as usize].max(secs / 20);
    let (mut out, mut t) = (Vec::new(), pick(gap / 2, gap));
    loop {
        let len = pick(2, 2 + stops.min(3) * 2).max(secs / 60);
        if t + len + 4 > secs || out.len() >= MAX_PAUSES { break }
        out.push([t, t + len]);
        t += len + pick(gap * 2 / 3, gap * 4 / 3);
    }
    out
}

#[derive(Deserialize)]
struct SuggestBody { text: String }
#[derive(Serialize)]
struct Suggested { secs: u32, pauses: Vec<[u32; 2]>, why: String, ai: bool }

/// Reads the model's answer: (seconds, stops, why).
fn read_plan(reply: &str) -> Option<(u32, u32, String)> {
    let v: serde_json::Value = serde_json::from_str(crate::emergency::first_object(reply)?).ok()?;
    let secs = u32::try_from(v["secs"].as_u64()?).ok()?.clamp(5, MAX_SECS);
    let stops = v["stops"].as_u64().unwrap_or(1).min(3) as u32;
    Some((secs, stops, v["why"].as_str().unwrap_or_default().trim().chars().take(60).collect()))
}

/// `POST /v1/typing/suggest {text}`: how long to show typing for this message, and where to pause.
async fn suggest(State(app): State<Arc<App>>, Json(b): Json<SuggestBody>) -> Res<Json<Suggested>> {
    let text: String = b.text.trim().chars().take(MAX_SUGGEST_TEXT).collect();
    if text.is_empty() { return Err(bad("Write the message first")) }
    let seed = when::now_ms() as u64;
    let conf = crate::ai_model::load(&app);
    let plan = if conf.ready() {
        match crate::emergency::ask_model(&conf, SUGGEST, &text).await { Ok(r) => read_plan(&r), Err(e) => { tracing::warn!("typing suggest: {e}"); None } }
    } else { None };
    Ok(Json(match plan {
        Some((secs, stops, why)) => Suggested { secs, pauses: spread(secs, stops, seed), why, ai: true },
        None => { let secs = plain_secs(&text); Suggested { secs, pauses: spread(secs, 1, seed), why: "From the length of the message".into(), ai: false } }
    }))
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/typing/suggest", post(suggest))
        .route("/v1/chats/{id}/typing", post(live))
        .route("/v1/chats/{id}/typing/show", post(show).get(show_state).delete(stop))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_steady_show_is_one_stretch() {
        assert_eq!(pattern(300, false, 7), vec![(true, 300)]);
        assert_eq!(pattern(20, true, 7), vec![(true, 20)]); // too short for a pause
    }

    #[test]
    fn a_rewrite_show_pauses_and_adds_up() {
        for secs in [40, 60, 120, 300, 600, MAX_SECS] {
            for seed in [1u64, 42, 99_999, u64::MAX] {
                let p = pattern(secs, true, seed);
                assert_eq!(p.iter().map(|s| s.1).sum::<u32>(), secs, "{secs}s seed {seed}");
                assert!(p.first().unwrap().0 && p.last().unwrap().0, "starts and ends typing");
                assert!(p.windows(2).all(|w| w[0].0 != w[1].0), "stretches alternate");
                assert!(p.last().unwrap().1 >= 15, "types long enough before sending");
                assert!(p.iter().all(|s| s.1 >= 4), "no blink-short stretch");
            }
        }
        assert!(pattern(600, true, 5).iter().filter(|s| !s.0).count() >= 3, "a long show has several pauses");
        assert!(pattern(600, true, 5).iter().any(|s| !s.0 && s.1 >= 15), "and a long one among them");
    }

    #[test]
    fn spread_pauses_fit_the_show() {
        assert!(spread(300, 0, 1).is_empty());
        assert!(spread(8, 3, 1).is_empty());
        for secs in [12, 20, 60, 300, 900] { for stops in 1..=3 { for seed in [1u64, 77, 123_456] {
            let ps = spread(secs, stops, seed);
            assert!(ps.len() <= MAX_PAUSES);
            assert!(ps.iter().all(|p| p[0] >= 1 && p[0] < p[1] && p[1] + 4 <= secs), "{secs}s {stops} {ps:?}");
            assert!(ps.windows(2).all(|w| w[0][1] < w[1][0]), "in order, apart");
            assert!(Ask { secs, rewrite: false, pauses: ps }.check().is_ok());
        } } }
        assert!(spread(120, 3, 5).len() > spread(120, 1, 5).len());
    }

    #[test]
    fn reads_a_plan_and_keeps_it_in_range() {
        assert_eq!(read_plan("ok {\"secs\": 240, \"stops\": 3, \"why\": \"An apology\"}"), Some((240, 3, "An apology".into())));
        assert_eq!(read_plan("{\"secs\": 99999, \"stops\": 9}"), Some((MAX_SECS, 3, String::new())));
        assert_eq!(read_plan("{\"secs\": 1}").unwrap().0, 5);
        assert_eq!(read_plan("no"), None);
        assert_eq!(plain_secs("hey"), 9);
    }

    #[test]
    fn two_shows_differ() { assert_ne!(pattern(300, true, 1), pattern(300, true, 2)); }

    #[test]
    fn an_ask_has_limits() {
        let ask = |secs, pauses: &[[u32; 2]]| Ask { secs, rewrite: true, pauses: pauses.to_vec() };
        assert!(ask(0, &[]).check().is_err());
        assert!(ask(MAX_SECS + 1, &[]).check().is_err());
        assert!(ask(600, &[]).check().is_ok());
        assert!(ask(20, &[[5, 7], [14, 17]]).check().is_ok());
        assert!(ask(20, &[[7, 5]]).check().is_err());
        assert!(ask(20, &[[14, 25]]).check().is_err());
    }

    #[test]
    fn drawn_pauses_play_as_drawn() {
        assert_eq!(with_pauses(20, &[[14, 17], [5, 7]]), vec![(true, 5), (false, 2), (true, 7), (false, 3), (true, 3)]);
        assert_eq!(with_pauses(20, &[]), vec![(true, 20)]);
        // Overlapping pauses join; one at the very start or end leaves a second of typing around it.
        assert_eq!(with_pauses(20, &[[0, 4], [3, 6], [18, 20]]), vec![(true, 1), (false, 5), (true, 12), (false, 1), (true, 1)]);
        for p in [with_pauses(20, &[[5, 7], [14, 17]]), with_pauses(600, &[[0, 600]])] {
            assert!(p.first().unwrap().0 && p.last().unwrap().0);
            assert!(p.windows(2).all(|w| w[0].0 != w[1].0));
        }
        assert_eq!(with_pauses(600, &[[0, 600]]).iter().map(|s| s.1).sum::<u32>(), 600);
    }

    #[test]
    fn a_late_show_starts_in_the_middle() {
        let steps = with_pauses(20, &[[5, 7], [14, 17]]);
        assert_eq!(skip(steps.clone(), 6), vec![(false, 1), (true, 7), (false, 3), (true, 3)]);
        assert_eq!(skip(steps.clone(), 0), steps);
        assert!(skip(steps, 20).is_empty());
    }
}
