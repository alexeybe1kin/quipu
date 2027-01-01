//! Writes out audio messages as they arrive, so their words are there before anyone opens them. What still has to
//! be heard is read from the store (newest first), so a restart loses nothing. One recording at a time, and the
//! owner always goes first: while they wait for another recording, this work pauses between two pieces.

use crate::store::Store;
use crate::{App, speech, transcript, when};
use axum::http::StatusCode;
use rusqlite::{Result as R, params};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use tokio::sync::Notify;

/// Recordings older than this are written out only when asked for.
const BACK_MS: i64 = 14 * 24 * 3600 * 1000;
/// Longer ones are music and lectures rather than messages: also only when asked for.
const LONGEST_MS: i64 = 10 * 60 * 1000;
const TICK: Duration = Duration::from_secs(60);
/// After a failure the same recording is tried again after so many minutes; the last one repeats.
const AGAIN_MIN: [i64; 4] = [1, 5, 30, 120];

static WAKE: LazyLock<Notify> = LazyLock::new(Notify::new);
/// What the owner is waiting for right now, by message id, with how many requests wait for it.
static WANTED: LazyLock<Mutex<HashMap<String, usize>>> = LazyLock::new(Default::default);

/// Something changed that may bring new work: a message came in, or the speech settings are different.
pub fn wake() { WAKE.notify_one() }

fn wanted_now() -> MutexGuard<'static, HashMap<String, usize>> { WANTED.lock().unwrap_or_else(PoisonError::into_inner) }

/// Held while the owner waits for the words of `mid` (or for a dictated text).
pub struct Wanted(String);

pub fn wanted(mid: &str) -> Wanted {
    *wanted_now().entry(mid.to_string()).or_default() += 1;
    Wanted(mid.to_string())
}

impl Drop for Wanted {
    fn drop(&mut self) {
        let mut w = wanted_now();
        if let Some(n) = w.get_mut(&self.0) { *n -= 1; if *n == 0 { w.remove(&self.0); } }
    }
}

/// Whether work on `mid` should wait: the owner wants something else, and not this one too.
fn in_the_way(mid: &str, wanted: &HashMap<String, usize>) -> bool { !wanted.is_empty() && !wanted.contains_key(mid) }

pub async fn give_way(mid: &str) {
    while in_the_way(mid, &wanted_now()) { tokio::time::sleep(Duration::from_millis(300)).await }
}

impl Store {
    /// Incoming recordings nobody has written out yet, newest first: (room, message id). `cloud`: the audio would
    /// leave the server, so chats with AI switched off are left out.
    fn unheard(&self, after: i64, cloud: bool) -> R<Vec<(String, String)>> {
        self.0.prepare("SELECT m.room, m.id FROM messages m JOIN rooms r ON r.id=m.room
            WHERE m.ts>?1 AND m.me=0 AND m.deleted=0 AND m.sched=0 AND r.hidden=0 AND (?2=0 OR coalesce(r.ai_off,0)=0)
              AND json_extract(m.content,'$.msgtype')='m.audio' AND coalesce(json_extract(m.content,'$.info.duration'),0)<=?3
              AND NOT EXISTS(SELECT 1 FROM kv WHERE k='stt:'||m.id)
            ORDER BY m.ts DESC LIMIT 200")?
            .query_map(params![after, cloud, LONGEST_MS], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
    }
}

/// Runs forever.
pub async fn run(app: Arc<App>) {
    tokio::spawn(speech::fetch_models());
    let mut failed: HashMap<String, (usize, i64)> = HashMap::new(); // tries, and when to try again
    loop {
        let (now, cloud) = (when::now_ms(), speech::cloud(&app)); // before the lock below: this reads the store too
        let list = app.store().unheard(now - BACK_MS, cloud).unwrap_or_else(|e| { tracing::error!("listen: {e}"); Vec::new() });
        failed.retain(|mid, _| list.iter().any(|(_, m)| m == mid));
        let next = list.into_iter().find(|(_, mid)| failed.get(mid).is_none_or(|f| f.1 <= now));
        let Some((room, mid)) = next else { rest().await; continue };
        match transcript::hear(app.clone(), room, mid.clone(), None, true).await {
            Ok(_) => { failed.remove(&mid); }
            Err((StatusCode::CONFLICT, _)) => rest().await, // no speech engine is set up
            Err((status, why)) => {
                let tries = failed.get(&mid).map_or(0, |f| f.0);
                tracing::warn!("listen: {why} (try {})", tries + 1);
                let again = if status == StatusCode::BAD_REQUEST { i64::MAX } else { now + AGAIN_MIN[tries.min(AGAIN_MIN.len() - 1)] * 60_000 };
                failed.insert(mid, (tries + 1, again));
            }
        }
    }
}

/// Until something comes in, or a minute has passed (a failed one may be due again).
async fn rest() { let _ = tokio::time::timeout(TICK, WAKE.notified()).await; }

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{RoomInfo, Setting};
    use crate::store_msgs::NewEvent;
    use serde_json::json;

    #[test]
    fn picks_new_incoming_recordings() {
        let s = Store::open(":memory:").unwrap();
        for room in ["!a", "!hidden", "!noai"] {
            s.upsert_room(room, &RoomInfo { name: room, pf: "wa", photo: None, group: false, peer: None }).unwrap();
        }
        let add = |room: &str, id: &str, ts: i64, me: bool, content: serde_json::Value| {
            s.add_event(&NewEvent { room, id, ts, sender: "@x:h", me, content: &content }, true).unwrap();
        };
        let voice = |ms: i64| json!({ "msgtype": "m.audio", "body": "v.ogg", "url": "mxc://h/1", "info": { "duration": ms } });
        add("!a", "$old", 5, false, voice(1000));
        add("!a", "$1", 100, false, voice(1000));
        add("!a", "$2", 200, false, json!({ "msgtype": "m.audio", "body": "v.ogg", "url": "mxc://h/1" }));
        add("!a", "$text", 210, false, json!({ "msgtype": "m.text", "body": "m.audio" }));
        add("!a", "$mine", 220, true, voice(1000));
        add("!a", "$song", 230, false, voice(LONGEST_MS + 1));
        add("!a", "$done", 240, false, voice(1000));
        add("!hidden", "$h", 250, false, voice(1000));
        add("!noai", "$n", 150, false, voice(1000));
        s.set(&transcript::cache_key("$done"), "{}").unwrap();
        s.set_flag("!hidden", Setting::Hidden, 1).unwrap();
        s.set_flag("!noai", Setting::AiOff, 1).unwrap();
        let ids = |cloud| s.unheard(10, cloud).unwrap().into_iter().map(|(_, id)| id).collect::<Vec<_>>();
        assert_eq!(ids(false), ["$2", "$n", "$1"]);
        assert_eq!(ids(true), ["$2", "$1"], "a chat the AI may not read stays on the server");
    }

    #[test]
    fn the_owner_goes_first() {
        let w = |ids: &[&str]| ids.iter().map(|i| (i.to_string(), 1)).collect::<HashMap<_, _>>();
        assert!(!in_the_way("$a", &w(&[])));
        assert!(in_the_way("$a", &w(&["$b"])));
        assert!(!in_the_way("$a", &w(&["$a", "$b"])), "the owner waits for this very one");
        { let _one = wanted("$t"); let _two = wanted("$t"); assert_eq!(wanted_now()["$t"], 2); }
        assert!(!wanted_now().contains_key("$t"));
    }
}
