//! Who is who in what the AI reads. The owner's own messages are signed "Me", and the model is told what other people
//! call them, so "Alexey, are you coming?" is known to be for the owner. Two chats, or two people in one group, with the
//! same name get something added that tells them apart.

use crate::App;
use crate::ai_text::{flat, unnamed};
use crate::poll::Vote;
use crate::store::{R, Store};
use std::collections::{HashMap, HashSet};

/// How the owner's messages are signed.
pub const ME: &str = "Me";
/// The owner's names, one per line, kept because the bridges forget theirs on a restart.
const OWNER: &str = "owner_names";
/// The name in the owner's Quipu profile.
pub const PROFILE: &str = "owner_name";
const MAX_NAMES: usize = 4;

impl Store {
    /// The names of these accounts of the owner, as the people in their chats see them.
    fn names_of(&self, own: &[String]) -> R<Vec<String>> {
        let mut out: Vec<String> = Vec::new();
        for user in own {
            let name: Option<String> = self.0.prepare("SELECT name FROM members WHERE user=?1 AND name<>'' GROUP BY name ORDER BY count(*) DESC LIMIT 1")?
                .query_map([user], |r| r.get(0))?.next().transpose()?;
            out.extend(name);
        }
        Ok(out)
    }

    /// Who voted for what in a poll.
    pub(crate) fn ai_votes(&self, poll: &str) -> R<Vec<Vote>> {
        self.0.prepare("SELECT v.answers, v.me, v.sender, coalesce(nullif(p.name,''), nullif(mb.name,''), '') FROM votes v
            LEFT JOIN members mb ON mb.room=v.room AND mb.user=v.sender
            LEFT JOIN accounts a ON a.user=v.sender LEFT JOIN people p ON p.id=a.person WHERE v.poll=?1 ORDER BY v.ts")?
            .query_map([poll], |r| {
                let (answers, sender, name): (String, String, String) = (r.get(0)?, r.get(2)?, r.get(3)?);
                Ok((serde_json::from_str(&answers).unwrap_or_default(), r.get(1)?, if name.is_empty() { unnamed(&sender) } else { flat(&name, 60) }))
            })?.collect()
    }
}

/// The names worth telling: real ones, each once.
fn real(names: impl Iterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for n in names.map(|n| flat(&n, 60)) {
        let named = n != "You" && !n.starts_with('@') && n.chars().any(char::is_alphabetic);
        if named && !out.iter().any(|o| o.to_lowercase() == n.to_lowercase()) { out.push(n) }
    }
    out.truncate(MAX_NAMES);
    out
}

/// One sentence for the model on who "Me" is.
pub fn owner(app: &App) -> String {
    let own = app.bridges.own_known(); // before the store: never hold both locks
    let store = app.store();
    let get = |k| store.get(k).ok().flatten().unwrap_or_default();
    let saved = get(OWNER);
    let live = store.names_of(&own).unwrap_or_default();
    let names = real(std::iter::once(get(PROFILE)).chain(live).chain(saved.lines().map(str::to_string)));
    let now = names.join("\n");
    if now != saved { if let Err(e) = store.set(OWNER, &now) { tracing::warn!("owner names: {e}") } }
    sentence(&names)
}

fn sentence(names: &[String]) -> String {
    let me = format!("\"{ME}\" is the owner of this app.");
    if names.is_empty() { return me }
    format!("{me} Other people call the owner {}: a message with that name is to or about the owner.", names.iter().map(|n| format!("\"{n}\"")).collect::<Vec<_>>().join(" or "))
}

/// New names for chats that share one: "Dana (Telegram)", or "Dana (WhatsApp 2)" when they are on the same app.
pub fn apart(mut chats: Vec<(&str, &str, &str)>) -> Vec<(String, String)> {
    chats.sort_unstable();
    let mut same: HashMap<String, Vec<(&str, &str, &str)>> = HashMap::new();
    for c in chats { same.entry(c.1.to_lowercase()).or_default().push(c) }
    let mut out = Vec::new();
    for list in same.into_values().filter(|l| l.len() > 1) {
        let mut on: HashMap<&str, usize> = HashMap::new();
        for (id, name, app) in list {
            let n = on.entry(app).or_default();
            *n += 1;
            out.push((id.to_string(), if *n == 1 { format!("{name} ({app})") } else { format!("{name} ({app} {n})") }));
        }
    }
    out
}

/// People of one chat who go by the same name: the last digits of each one's number. The same person's other kinds of
/// account have no number, so nobody is split in two.
pub fn twins<'a>(people: impl Iterator<Item = (&'a str, &'a str)>) -> HashMap<&'a str, String> {
    let mut by_name: HashMap<&str, HashSet<&str>> = HashMap::new();
    for (name, user) in people.filter(|(n, u)| *n != ME && unnamed(u).starts_with('+') && !n.starts_with('+')) { by_name.entry(name).or_default().insert(user); }
    by_name.into_values().filter(|u| u.len() > 1).flatten().map(|u| {
        let n = unnamed(u);
        (u, n[n.len().saturating_sub(4)..].to_string())
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_owner_is_known_by_every_real_name_once() {
        let names = real(["Alexey", "alexey", "You", "+49170", "@me:h", "Лёша"].map(String::from).into_iter());
        assert_eq!(names, vec!["Alexey", "Лёша"]);
        assert!(sentence(&names).contains("call the owner \"Alexey\" or \"Лёша\""));
        assert_eq!(sentence(&[]), "\"Me\" is the owner of this app.");
    }

    #[test]
    fn chats_with_one_name_are_told_apart() {
        let mut got = apart(vec![("!a", "Dana", "WhatsApp"), ("!b", "dana", "Telegram"), ("!c", "Dana", "WhatsApp"), ("!d", "Omer", "WhatsApp")]);
        got.sort();
        let want = [("!a", "Dana (WhatsApp)"), ("!b", "dana (Telegram)"), ("!c", "Dana (WhatsApp 2)")];
        assert_eq!(got, want.map(|(a, b)| (a.to_string(), b.to_string())));
    }

    #[test]
    fn people_with_one_name_get_the_end_of_their_number() {
        let got = twins([("Dana", "@whatsapp_972501111:h"), ("Dana", "@whatsapp_972502222:h"), ("Dana", "@whatsapp_lid-9:h"), ("Omer", "@whatsapp_3:h")].into_iter());
        assert_eq!(got.len(), 2);
        assert_eq!(got["@whatsapp_972501111:h"], "1111");
        assert!(twins([("Dana", "@whatsapp_1:h"), ("Dana", "@whatsapp_lid-9:h")].into_iter()).is_empty(), "may be one person");
    }
}
