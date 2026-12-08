//! Messages that wait for something the other person does instead of a clock time: they reply, they read
//! what you sent, or they start typing. A waiting message is a scheduled row whose time is a marker far in
//! the future; when the thing happens the row gets a real time and the scheduler sends it (after its
//! typing show, when it has one).

use crate::store::Store;
use crate::{App, typing, when};
use rusqlite::{Result as R, params};
use std::collections::HashMap;

/// 2100-01-01 UTC. A scheduled row at `FAR + n` waits for trigger `n`.
const FAR: i64 = 4_102_444_800_000;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Trigger { Reply = 1, Read = 2, Typing = 3 }

const ALL: [Trigger; 3] = [Trigger::Reply, Trigger::Read, Trigger::Typing];

impl Trigger {
    /// What the apps send as the schedule time: "when:reply", "when:read", "when:typing".
    pub fn parse(at: &str) -> Option<Self> {
        match at.trim().strip_prefix("when:")? { "reply" => Some(Self::Reply), "read" => Some(Self::Read), "typing" => Some(Self::Typing), _ => None }
    }
    pub fn marker(self) -> i64 { FAR + self as i64 }
    pub fn label(self) -> &'static str {
        match self { Self::Reply => "When they reply", Self::Read => "When they read your message", Self::Typing => "When they start typing" }
    }
}

/// The label of a waiting row, by its time; None for a row with a real time.
pub fn label_of(ts: i64) -> Option<&'static str> { ALL.into_iter().find(|t| t.marker() == ts).map(Trigger::label) }

/* ---------- A wait after it happens: exact, or a random time in a range ---------- */

/// Longest wait after the trigger, in seconds.
pub const MAX_DELAY: u32 = 3600;
const DELAYS: &str = "sched_delay";

/// `[min, max]` seconds as the apps send it; None when it is not a range inside the limit.
pub fn check_delay(d: [u32; 2]) -> Option<[u32; 2]> { (d[0] <= d[1] && d[1] <= MAX_DELAY).then_some(d) }

fn delays(app: &App) -> HashMap<String, [u32; 2]> {
    app.store().get(DELAYS).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}
fn save_delays(app: &App, d: &HashMap<String, [u32; 2]>) {
    if let Err(e) = app.store().set(DELAYS, &serde_json::to_string(d).unwrap_or_else(|_| "{}".into())) { tracing::error!("wait delays: {e}") }
}
/// Remembers the wait for waiting message `sid`; `[0, 0]` is no wait and is not kept.
pub fn set_delay(app: &App, sid: &str, d: [u32; 2]) {
    if d[1] == 0 { return }
    let mut all = delays(app);
    all.insert(sid.into(), d);
    save_delays(app, &all);
}
/// The message was cancelled or its moment came: its wait is forgotten. Returns it.
pub fn take_delay(app: &App, sid: &str) -> Option<[u32; 2]> {
    let mut all = delays(app);
    let d = all.remove(sid)?;
    save_delays(app, &all);
    Some(d)
}
/// A time inside the range, in seconds; `seed` decides which.
fn pick(d: [u32; 2], seed: u64) -> u32 {
    let mut x = seed | 1;
    x ^= x << 13; x ^= x >> 7; x ^= x << 17;
    d[0] + (x % u64::from(d[1] - d[0] + 1)) as u32
}

impl Store {
    fn waiting(&self, room: &str, marker: i64) -> R<Vec<String>> {
        self.0.prepare("SELECT id FROM messages WHERE room=?1 AND sched=1 AND ts=?2")?
            .query_map(params![room, marker], |r| r.get(0))?.collect()
    }
    fn set_due(&self, id: &str, ts: i64) -> R<()> {
        self.0.execute("UPDATE messages SET ts=?2 WHERE id=?1 AND sched=1", params![id, ts]).map(|_| ())
    }
    /// Whether the other side still has a message of the owner's to read.
    pub fn has_unread_sent(&self, room: &str) -> R<bool> {
        self.0.prepare("SELECT 1 FROM messages WHERE room=?1 AND me=1 AND read=0 AND sched=0 AND deleted=0 LIMIT 1")?.exists([room])
    }
}

/// It happened in `room`: the messages waiting for it get their time. Called from the sync loop, so it
/// only touches the store; the scheduler does the sending.
pub fn fire(app: &App, room: &str, t: Trigger) {
    let ids = match app.store().waiting(room, t.marker()) { Ok(ids) => ids, Err(e) => { tracing::warn!("waiting messages: {e}"); return } };
    if ids.is_empty() { return }
    let now = when::now_ms();
    for id in ids {
        // First the wait the owner asked for, then the typing show when there is one, then the message.
        let wait = take_delay(app, &id).map_or(0, |d| pick(d, now as u64 ^ (id.len() as u64).wrapping_mul(0x9E37_79B9)));
        let due = now + i64::from(wait + typing::secs_of(app, &id)) * 1000;
        if let Err(e) = app.store().set_due(&id, due) { tracing::warn!("waiting message: {e}"); continue }
        typing::move_due(app, &id, due);
    }
    let chat = app.store().chat(room, &app.signer).ok().flatten();
    if let Some(chat) = chat { app.emit(crate::model::Event::Chat { chat }) } // the bubble's label is a time now
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_the_apps_send() {
        assert_eq!(Trigger::parse("when:reply"), Some(Trigger::Reply));
        assert_eq!(Trigger::parse(" when:read "), Some(Trigger::Read));
        assert_eq!(Trigger::parse("when:typing"), Some(Trigger::Typing));
        assert_eq!(Trigger::parse("when:online"), None);
        assert_eq!(Trigger::parse("Tomorrow 09:00"), None);
    }

    #[test]
    fn a_wait_is_a_range_inside_the_limit_and_the_pick_stays_in_it() {
        assert_eq!(check_delay([5, 10]), Some([5, 10]));
        assert_eq!(check_delay([10, 10]), Some([10, 10]));
        assert_eq!(check_delay([10, 5]), None);
        assert_eq!(check_delay([0, MAX_DELAY + 1]), None);
        let got: Vec<u32> = (1..200u64).map(|s| pick([5, 10], s * 7919)).collect();
        assert!(got.iter().all(|n| (5..=10).contains(n)));
        assert!(got.iter().any(|n| *n == 5) && got.iter().any(|n| *n == 10), "both ends can come up");
        assert!((1..50u64).all(|s| pick([10, 10], s) == 10));
    }

    #[test]
    fn a_marker_names_its_trigger_and_no_real_time_does() {
        for t in ALL { assert_eq!(label_of(t.marker()), Some(t.label())) }
        assert_eq!(label_of(when::now_ms()), None);
        assert_eq!(label_of(FAR), None);
    }

    #[test]
    fn a_waiting_row_gets_a_time_only_for_its_own_trigger() {
        let s = Store::open(":memory:").unwrap();
        s.add_message("!a", "sched-1", Trigger::Reply.marker(), true, "hi", true).unwrap();
        s.add_message("!a", "sched-2", Trigger::Read.marker(), true, "yo", true).unwrap();
        assert_eq!(s.waiting("!a", Trigger::Reply.marker()).unwrap(), vec!["sched-1"]);
        assert!(s.waiting("!b", Trigger::Reply.marker()).unwrap().is_empty());
        assert!(s.due(when::now_ms()).unwrap().is_empty(), "a waiting message is never due by the clock");
        s.set_due("sched-1", 5).unwrap();
        assert_eq!(s.due(10).unwrap().len(), 1);
        assert!(s.waiting("!a", Trigger::Reply.marker()).unwrap().is_empty());
        assert_eq!(s.waiting("!a", Trigger::Read.marker()).unwrap(), vec!["sched-2"]);
    }
}
