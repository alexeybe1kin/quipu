//! The worker behind emergencies (see emergency.rs): rates new messages as they arrive. While the AI provider is down the
//! messages wait, and are rated once it is back if they are still fresh. What is found late comes as one notification, and
//! not at all when the owner has written in that chat since.

use crate::App;
use crate::ai_context::Line;
use crate::ai_health::{Health, Trouble, tell};
use crate::ai_model::Conf;
use crate::emergency::{PER_TICK, SYSTEM, Verdict, Window, ask_checked, parse_verdict, prompt};
use crate::model::Event;
use crate::store::R;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

const TICK: Duration = Duration::from_secs(30);
/// After this many unreadable answers for a room its messages count as rated, so one bad room cannot loop forever.
const MAX_FAILS: u32 = 3;
/// An emergency found this long after its message is late.
const LATE_MS: i64 = 15 * 60_000;

/// An emergency found late, waiting to be told with the others.
struct Late { chat: String, msg: String, name: String, ts: i64, body: String }

/// The new message the verdict is about: the one its quote comes from, else the newest.
fn meant<'a>(new: &[&'a Line], quote: &str) -> Option<&'a Line> {
    let q = quote.trim().trim_end_matches('…').to_lowercase();
    new.iter().rev().find(|l| q.chars().count() >= 4 && l.text.to_lowercase().contains(&q)).or(new.last()).copied()
}

/// Whether the owner wrote in the chat after the message, so they have seen it.
fn answered(w: &Window, msg: &Line) -> bool { w.talk.lines.iter().any(|l| l.me && l.ts > msg.ts) }

/// Logs a new emergency and shows the flag in every open app. A fresh one goes to the phone at once, a late one is returned.
fn raise(app: &App, room: &str, msg: &Line, v: &Verdict, now: i64) -> Option<Late> {
    match app.store().add_emergency(room, &msg.id, msg.ts, v) {
        Ok(true) => {}
        Ok(false) => return None,
        Err(e) => { tracing::error!("emergency log: {e}"); return None }
    }
    tracing::info!("emergency in {room}"); // never what it is about: logs are not private
    let chat = app.store().chat(room, &app.signer).ok().flatten()?;
    let (id, name) = (chat.id.clone(), chat.name.clone());
    app.emit(Event::Chat { chat });
    let body = if v.reason.is_empty() { v.quote.clone() } else { v.reason.clone() };
    if now - msg.ts > LATE_MS { return Some(Late { chat: id, msg: msg.id.clone(), name, ts: msg.ts, body }) }
    crate::push::notify_emergency(app, &id, &msg.id, &format!("Emergency: {name}"), &body);
    None
}

/// The one notification for everything found late: the newest one's (chat, message), and a title and text for all.
fn late_note(late: &[Late], now: i64) -> Option<(String, String, String, String)> {
    let newest = late.iter().max_by_key(|l| l.ts)?;
    let (title, body) = if let [one] = late {
        (format!("Emergency {} min ago: {}", (now - one.ts) / 60_000, one.name), one.body.clone())
    } else {
        let mut names: Vec<&str> = late.iter().map(|l| l.name.as_str()).collect();
        names.dedup();
        (format!("{} possible emergencies in the last hours", late.len()), names.join(", "))
    };
    Some((newest.chat.clone(), newest.msg.clone(), title, body))
}

fn flush(app: &App, late: &mut Vec<Late>, now: i64) {
    if let Some((chat, msg, title, body)) = late_note(late, now) { crate::push::notify_emergency(app, &chat, &msg, &title, &body) }
    late.clear();
}

struct Watch { fails: HashMap<String, u32>, health: Health, late: Vec<Late> }

impl Watch {
    /// Rates one chat's new messages. They stay unrated while the provider is down.
    async fn rate(&mut self, app: &App, conf: &Conf, owner: &str, room: &str, now: i64) -> R<()> {
        let w = app.store().em_window(room, now)?;
        let Some(w) = w else { return Ok(()) };
        let newest = w.talk.lines.iter().map(|l| l.ts).max().unwrap_or(now);
        let new = w.new_lines(now);
        if new.is_empty() { return app.store().set_em_rated(room, newest) }
        let answer = ask_checked(conf, SYSTEM, &prompt(&w, owner)).await;
        if let Err(Trouble::Provider(status, e)) = answer {
            tracing::warn!("emergency check: {e}");
            let told = self.health.fails(&app.store(), status, now)?;
            if told { tell(app, conf, status, now) }
            return Ok(());
        }
        self.health.works(&app.store(), now)?;
        match answer.map_err(Trouble::text).and_then(|t| parse_verdict(&t).ok_or_else(|| "no verdict in the answer".into())) {
            Ok(v) => {
                self.fails.remove(room);
                app.store().set_em_rated(room, newest)?;
                let msg = meant(&new, &v.quote).filter(|m| v.emergency && !(now - m.ts > LATE_MS && answered(&w, m)));
                if let Some(msg) = msg { self.late.extend(raise(app, room, msg, &v, now)) }
            }
            Err(e) => {
                tracing::warn!("emergency check {room}: {e}");
                let n = self.fails.entry(room.to_string()).or_insert(0);
                *n += 1;
                if *n >= MAX_FAILS { self.fails.remove(room); app.store().set_em_rated(room, newest)?; }
            }
        }
        Ok(())
    }

    async fn tick(&mut self, app: &App, now: i64) -> R<()> {
        if self.health.resting(now) { return Ok(()) }
        let mut due = app.store().em_due(now)?;
        let mut last = (due.len() as i64) < PER_TICK;
        let conf = crate::ai_model::load(app);
        // Nothing to ask yet: leave the messages unrated until a model is set up.
        if !due.is_empty() && conf.ready() {
            if self.health.down() {
                last = due.len() == 1; // the others follow next round if this one is answered
                due = vec![due.swap_remove(self.health.turn(due.len()))];
            }
            let owner = crate::ai_names::owner(app);
            for room in due {
                if let Err(e) = self.rate(app, &conf, &owner, &room, now).await { tracing::error!("emergency check {room}: {e}") }
                if self.health.down() { break }
            }
        }
        // More chats than fit in one round: the late ones are told together after the last round.
        if last || self.health.down() { flush(app, &mut self.late, now) }
        Ok(())
    }
}

pub async fn run(app: Arc<App>) {
    let mut w = Watch { fails: HashMap::new(), health: Health::default(), late: Vec::new() };
    loop {
        tokio::time::sleep(TICK).await;
        if let Err(e) = w.tick(&app, crate::when::now_ms()).await { tracing::error!("emergencies: {e}") }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;

    #[test]
    fn a_verdict_finds_its_message_and_an_answered_chat_is_known() {
        const NOW: i64 = 1_000_000_000_000;
        let s = Store::open(":memory:").unwrap();
        s.0.execute_batch(&format!("INSERT INTO rooms(id,name,pf,grp) VALUES('!a','Anna','wa',0);
            INSERT INTO messages(id,room,ts,sender,me,body) VALUES('1','!a',{a},'@x:h',0,'dad fell, call me now'),
              ('2','!a',{b},'@me:h',1,'calling'),('3','!a',{c},'@x:h',0,'thanks');", a = NOW - 90_000, b = NOW - 60_000, c = NOW - 30_000)).unwrap();
        let w = s.em_window("!a", NOW).unwrap().unwrap();
        let new = w.new_lines(NOW);
        let dad = meant(&new, "Call me now").unwrap();
        assert_eq!((dad.id.as_str(), meant(&new, "").unwrap().id.as_str()), ("1", "3"), "the quoted message, else the newest");
        assert!(answered(&w, dad) && !answered(&w, new[1]));
    }

    #[test]
    fn late_emergencies_come_as_one_notification() {
        let late = |name: &str, min: i64| Late { chat: format!("!{name}"), msg: format!("m-{name}"), name: name.into(), ts: -min * 60_000, body: "Fell down".into() };
        assert!(late_note(&[], 0).is_none());
        let (chat, _, title, body) = late_note(&[late("Anna", 40)], 0).unwrap();
        assert_eq!((chat.as_str(), title.as_str(), body.as_str()), ("!Anna", "Emergency 40 min ago: Anna", "Fell down"));
        let (chat, _, title, body) = late_note(&[late("Anna", 40), late("Ben", 20), late("Cleo", 90)], 0).unwrap();
        assert_eq!((chat.as_str(), title.as_str(), body.as_str()), ("!Ben", "3 possible emergencies in the last hours", "Anna, Ben, Cleo"));
    }
}
