//! Notices when the AI provider stops answering. The emergency checks ask it all day, so they see it first. The owner gets
//! one phone alert per outage, because emergencies and date reminders stop with it and nothing else would say so. While it
//! is down only one question every few minutes is sent, to see whether it is back.

use crate::App;
use crate::ai_model::{Conf, refusal};
use crate::store::{R, Store};

const MINUTE: i64 = 60_000;
/// When the owner was last told (ms). Kept, so a restart during an outage does not tell them again.
const TOLD: &str = "ai_down_told";
/// A provider that comes and goes is reported at most this often.
const QUIET: i64 = 12 * 60 * MINUTE;
/// A network problem may pass by itself; a refused key does not.
const WAIT: i64 = 30 * MINUTE;
const FIRST_RETRY: i64 = MINUTE;
const RETRY: i64 = 5 * MINUTE;

/// Why a question got no usable answer.
#[derive(Debug)]
pub enum Trouble {
    /// The provider takes no questions at all: its HTTP status, or none when it could not be reached.
    Provider(Option<u16>, String),
    /// Only this question failed.
    Question(String),
}

impl Trouble {
    pub fn of(status: u16, text: String) -> Self {
        match status { 401..=404 | 408 | 429 | 500.. => Trouble::Provider(Some(status), text), _ => Trouble::Question(text) }
    }
    pub fn text(self) -> String { match self { Trouble::Provider(_, t) | Trouble::Question(t) => t } }
}

/// How the provider is doing.
#[derive(Default)]
pub struct Health { since: Option<i64>, tries: u32, next: i64 }

impl Health {
    pub fn down(&self) -> bool { self.since.is_some() }
    /// Whether it is too early to ask again.
    pub fn resting(&self, now: i64) -> bool { self.down() && now < self.next }
    /// Which of `n` waiting chats to try while it is down, a different one each time.
    pub fn turn(&self, n: usize) -> usize { self.tries as usize % n.max(1) }

    pub fn works(&mut self, store: &Store, now: i64) -> R<()> {
        *self = Self::default();
        if told(store)?.is_some_and(|t| now - t > QUIET) { store.set(TOLD, "")? }
        Ok(())
    }

    /// Notes a failure; true when the owner should be told now.
    pub fn fails(&mut self, store: &Store, status: Option<u16>, now: i64) -> R<bool> {
        let since = *self.since.get_or_insert(now);
        self.tries += 1;
        self.next = now + if self.tries == 1 { FIRST_RETRY } else { RETRY };
        let sure = if matches!(status, Some(401..=404)) { self.tries >= 2 } else { now - since >= WAIT };
        if !sure || told(store)?.is_some() { return Ok(false) }
        store.set(TOLD, &now.to_string())?;
        Ok(true)
    }
}

fn told(store: &Store) -> R<Option<i64>> { Ok(store.get(TOLD)?.and_then(|s| s.parse().ok())) }

fn message(conf: &Conf, status: Option<u16>) -> String {
    let why = match status { Some(s @ (401..=404 | 429)) => refusal(s, &conf.name()), _ => format!("{} hasn't answered for a while", conf.name()) };
    format!("{why}. Until it works, Quipu can't warn you about emergencies.")
}

/// The phone alert. It opens Quipu, not a chat.
pub fn tell(app: &App, conf: &Conf, status: Option<u16>, now: i64) {
    crate::push::notify_note(app, "", &format!("ai-down-{now}"), "Quipu's AI stopped working", &message(conf, status));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refused_key_is_told_once_per_outage_even_after_a_restart() {
        let s = Store::open(":memory:").unwrap();
        let mut h = Health::default();
        assert!(!h.fails(&s, Some(401), 0).unwrap(), "one failure may be a hiccup");
        assert!(h.resting(FIRST_RETRY - 1) && !h.resting(FIRST_RETRY));
        assert!(h.fails(&s, Some(401), FIRST_RETRY).unwrap());
        assert!(h.resting(FIRST_RETRY + RETRY - 1));
        assert!(!h.fails(&s, Some(401), 10 * MINUTE).unwrap());
        let mut h = Health::default();
        for i in 0..5 { assert!(!h.fails(&s, Some(401), (20 + i) * MINUTE).unwrap(), "restarted") }
        h.works(&s, 30 * MINUTE).unwrap();
        assert!(!h.down());
        for i in 0..5 { assert!(!h.fails(&s, Some(401), (40 + i) * MINUTE).unwrap(), "comes and goes") }
        let later = QUIET + 60 * MINUTE;
        h.works(&s, later).unwrap();
        h.fails(&s, Some(401), later).unwrap();
        assert!(h.fails(&s, Some(401), later + MINUTE).unwrap(), "a new outage");
    }

    #[test]
    fn a_network_problem_is_told_when_it_lasts() {
        let s = Store::open(":memory:").unwrap();
        let mut h = Health::default();
        assert!(!h.fails(&s, None, 0).unwrap() && !h.fails(&s, Some(503), 10 * MINUTE).unwrap());
        assert!(h.fails(&s, None, WAIT).unwrap());
    }

    #[test]
    fn a_question_the_provider_dislikes_is_not_an_outage() {
        assert!(matches!(Trouble::of(400, String::new()), Trouble::Question(_)));
        for s in [401, 402, 404, 429, 500, 529] { assert!(matches!(Trouble::of(s, String::new()), Trouble::Provider(..)), "{s}") }
    }
}
