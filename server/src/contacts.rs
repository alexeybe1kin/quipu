//! People from the apps' own address books, for linking accounts on a contact card: everyone the bridge
//! knows (not only people there is a chat with), and one person found by what the owner pastes: a phone
//! number, a wa.me or t.me link, an Instagram or TikTok profile link, or a user name. Their name and photo are kept
//! (`known`), so a linked account without a chat still shows who it is.

use crate::api::{Res, bad};
use crate::block::app_name;
use crate::matrix::platform_of;
use crate::people::Candidate;
use crate::store::{R, Store};
use crate::App;
use axum::extract::State;
use axum::Json;
use axum::http::StatusCode;
use rusqlite::params;
use serde::Deserialize;
use serde_json::Value;
use std::sync::Arc;

const MAX_QUERY: usize = 300;
const MIN_PHONE_DIGITS: usize = 7;
const MAX_PHONE_DIGITS: usize = 15;

impl Store {
    pub fn remember(&self, user: &str, name: &str, photo: Option<&str>) -> R<()> {
        self.0.execute("INSERT INTO known(user, name, photo) VALUES(?1, ?2, ?3)
            ON CONFLICT(user) DO UPDATE SET name=excluded.name, photo=coalesce(excluded.photo, known.photo)", params![user, name, photo]).map(|_| ())
    }
}

/// What a pasted text points at: the app and the name that app knows the person by.
#[derive(Debug, PartialEq)]
pub struct Target { pub pf: &'static str, pub id: String }

fn digits(s: &str) -> String { s.chars().filter(char::is_ascii_digit).collect() }

/// The first path part after `host/` in a link, without "@", a query or a trailing slash.
fn after(q: &str, host: &str) -> Option<String> {
    let rest = &q[q.find(host)? + host.len()..];
    let part = rest.split(['/', '?', '#']).find(|p| !p.is_empty())?;
    let name = part.trim_start_matches('@');
    (!name.is_empty()).then(|| name.to_string())
}

fn user_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
}

pub fn parse(q: &str) -> Result<Target, &'static str> {
    let q = q.trim();
    if q.is_empty() { return Err("Paste a phone number or a profile link") }
    if q.len() > MAX_QUERY { return Err("That is too long for a number or a link") }
    let low = q.to_lowercase();
    if low.contains("tiktok.com/") {
        return after(&low, "tiktok.com/").filter(|n| user_name(n)).map(|id| Target { pf: "tt", id }).ok_or("That TikTok link has no user name");
    }
    if low.contains("instagram.com/") {
        const PAGES: [&str; 6] = ["p", "reel", "reels", "stories", "explore", "direct"];
        return after(&low, "instagram.com/").filter(|n| user_name(n) && !PAGES.contains(&n.as_str()))
            .map(|id| Target { pf: "ig", id }).ok_or("Paste the link to their profile, not to a post");
    }
    if low.contains("t.me/") {
        return after(&low, "t.me/").filter(|n| user_name(n)).map(|id| Target { pf: "tg", id }).ok_or("Paste the link to their profile, like t.me/name");
    }
    let phone = if low.contains("wa.me/") { after(&low, "wa.me/").map(|p| digits(&p)) }
        else if let Some(at) = low.find("phone=") { Some(digits(low[at + 6..].split('&').next().unwrap_or_default())) }
        else if q.chars().all(|c| c.is_ascii_digit() || " +-().".contains(c)) { Some(digits(q)) }
        else { None };
    if let Some(p) = phone {
        let p = p.strip_prefix("00").unwrap_or(&p); // 00 is how "+" is dialled in many countries
        return if !p.starts_with('0') && (MIN_PHONE_DIGITS..=MAX_PHONE_DIGITS).contains(&p.len()) { Ok(Target { pf: "wa", id: format!("+{p}") }) }
            else { Err("Write the whole number with its country code, like +972 50 123 4567") };
    }
    let name = low.trim_start_matches('@');
    if user_name(name) { return Ok(Target { pf: "ig", id: name.to_string() }) }
    Err("Paste a phone number, or a link to their Instagram or TikTok profile")
}

/// What the owner typed when they already chose the app. A bare name or number is taken as that app's.
pub fn parse_on(pf: &str, q: &str) -> Result<Target, String> {
    if pf == "tt" { return Err(TIKTOK_NO_SEARCH.into()) }
    let mut t = parse(q)?;
    let link = q.contains('/');
    match (pf, t.pf) {
        (want, got) if want == got => {}
        // Telegram takes both a user name and a phone number.
        ("tg", "ig" | "wa") if !link => t.pf = "tg",
        // Digits alone can be an Instagram user name.
        ("ig", "wa") if !link && user_name(q.trim()) => t = Target { pf: "ig", id: q.trim().to_string() },
        ("wa", _) if !link => return Err("WhatsApp finds people by phone number, with the country code".into()),
        (_, got) if link => return Err(format!("That link is for {}", app_name(got))),
        _ => return Err(format!("Write their {} user name", app_name(pf))),
    }
    Ok(t)
}

/// The TikTok bridge has no user search and can't start a chat, only carry on one that exists.
const TIKTOK_NO_SEARCH: &str = "Quipu can't search TikTok. Write to them once in the TikTok app, then pick the chat here";

/// A bridge's answer about one person, as a candidate; None when it names no Matrix account.
fn candidate(app: &App, v: &Value) -> Option<Candidate> {
    let user = v["mxid"].as_str().filter(|u| u.starts_with('@'))?.to_string();
    let name = v["name"].as_str().map(crate::tags::plain_name).filter(|n| !n.is_empty())
        .or_else(|| v["id"].as_str()).unwrap_or("Someone").to_string();
    let photo = v["avatar_url"].as_str().filter(|p| p.starts_with("mxc://"));
    if let Err(e) = app.store().remember(&user, &name, photo) { tracing::warn!("remember contact: {e}") }
    Some(Candidate {
        pf: platform_of(std::slice::from_ref(&user)), name, user,
        photo: photo.and_then(|p| app.signer.path(p, Some((96, 96)))),
        chat: v["dm_room_mxid"].as_str().filter(|r| !r.is_empty()).map(str::to_string),
        handle: handle(v),
    })
}

/// The user name ("@some.name"), or else the phone number, among a person's identifiers ("instagram:some.name", "tel:+972…").
fn handle(v: &Value) -> Option<String> {
    let ids: Vec<(&str, &str)> = v["identifiers"].as_array()?.iter().filter_map(|i| i.as_str()?.split_once(':')).collect();
    let name = ids.iter().find(|(kind, n)| matches!(*kind, "instagram" | "telegram" | "tiktok") && !n.is_empty());
    name.map(|(_, n)| format!("@{}", n.trim_start_matches('@')))
        .or_else(|| ids.iter().find(|(kind, _)| *kind == "tel").map(|(_, n)| n.to_string()))
}

/// Everyone in the connected apps' address books, by name. An app that cannot list its contacts adds nothing.
pub async fn address_books(app: &App) -> Vec<Candidate> {
    let mut out = Vec::new();
    for b in app.bridges.all() {
        match app.bridges.contacts(b).await {
            Ok(list) => out.extend(list.iter().filter_map(|v| candidate(app, v))),
            Err(e) => tracing::info!("{} contacts: {e}", b.pf),
        }
    }
    out.sort_by_key(|c| c.name.to_lowercase());
    out
}

#[derive(Deserialize)]
pub struct FindBody { q: String, pf: Option<String> }

/// POST /v1/people/find `{q, pf?}`: the person a pasted number or link points at. With `pf`, `q` is their user
/// name or number on that app.
pub async fn find(State(app): State<Arc<App>>, Json(b): Json<FindBody>) -> Res<Json<Candidate>> {
    let t = match b.pf.as_deref() { Some(pf) => parse_on(pf, &b.q).map_err(|e| bad(&e))?, None => parse(&b.q).map_err(bad)? };
    if t.pf == "tt" { return Err(bad(TIKTOK_NO_SEARCH)) }
    let name = app_name(t.pf);
    let bridge = app.bridges.find(t.pf).ok_or_else(|| bad(&format!("{name} is not connected here yet")))?;
    let phone = t.id.starts_with('+');
    let nobody = || bad(&if t.pf == "tg" && phone { "Telegram only finds numbers saved in your Telegram contacts. Try their user name".into() }
        else { format!("Nobody on {name} matches that") });
    // Instagram resolves only its own numeric ids, so a user name goes straight to the search.
    let direct = if t.pf == "ig" { None } else { Some(app.bridges.resolve(bridge, &t.id).await) };
    let hit = match direct {
        Some(Ok(v)) => v,
        Some(Err(e)) if phone => return Err(if t.pf == "tg" || e.contains("not on WhatsApp") { nobody() } else { no_answer(name) }),
        // No direct lookup by user name: search, and take the account with exactly that user name.
        _ => app.bridges.search(bridge, &t.id).await.map_err(|_| no_answer(name))?.into_iter()
            .find(|v| named(v, &t.id)).ok_or_else(nobody)?,
    };
    let found = candidate(&app, &hit).ok_or_else(nobody)?;
    if app.bridges.own_known().contains(&found.user) { return Err(bad("That is your own account")) }
    Ok(Json(found))
}

/// The app is signed out, offline or limits searches: not the same as "nobody by that name".
fn no_answer(name: &str) -> (StatusCode, String) {
    (StatusCode::BAD_GATEWAY, format!("{name} didn't answer. Check it in Settings, Connected apps, then try again"))
}

/// Whether a search result is the account with this user name (in its identifiers, or as its name).
pub(crate) fn named(v: &Value, user_name: &str) -> bool {
    let is = |s: &str| s.trim_start_matches('@').rsplit(':').next().is_some_and(|n| n.eq_ignore_ascii_case(user_name));
    v["identifiers"].as_array().is_some_and(|l| l.iter().filter_map(Value::as_str).any(is)) || v["name"].as_str().is_some_and(is)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pasted_text_names_an_app_and_a_person() {
        let t = |pf, id: &str| Ok(Target { pf, id: id.to_string() });
        assert_eq!(parse("+972 50-123 4567"), t("wa", "+972501234567"));
        assert_eq!(parse("https://wa.me/972501234567?text=hi"), t("wa", "+972501234567"));
        assert_eq!(parse("https://api.whatsapp.com/send?phone=972501234567&text=x"), t("wa", "+972501234567"));
        assert_eq!(parse("https://www.instagram.com/Some.Name_1/?hl=en"), t("ig", "some.name_1"));
        assert_eq!(parse("@some.name"), t("ig", "some.name"));
        assert_eq!(parse("https://www.tiktok.com/@dancer?lang=en"), t("tt", "dancer"));
        assert!(parse("https://www.instagram.com/reel/abc/").is_err());
        assert!(parse("12345").is_err());
        assert!(parse("two words").is_err());
        assert!(parse("  ").is_err());
    }

    #[test]
    fn a_name_or_number_goes_to_the_chosen_app() {
        let t = |pf, id: &str| Ok(Target { pf, id: id.to_string() });
        assert_eq!(parse_on("ig", "@Some.Name"), t("ig", "some.name"));
        assert_eq!(parse_on("ig", "12345678"), t("ig", "12345678"));
        assert_eq!(parse_on("tg", "@some_name"), t("tg", "some_name"));
        assert_eq!(parse_on("tg", "https://t.me/some_name"), t("tg", "some_name"));
        assert_eq!(parse_on("tg", "+972 50 123 4567"), t("tg", "+972501234567"));
        assert_eq!(parse_on("wa", "00972 50 123 4567"), t("wa", "+972501234567"));
        assert!(parse_on("wa", "050 123 4567").is_err(), "no country code");
        assert!(parse_on("wa", "some.name").is_err());
        assert_eq!(parse_on("tg", "https://instagram.com/some.name"), Err("That link is for Instagram".to_string()));
        assert!(parse_on("tt", "dancer").is_err());
    }

    #[test]
    fn shows_the_user_name_before_the_number() {
        assert_eq!(handle(&json!({ "identifiers": ["tel:+972501234567", "telegram:some_name"] })).as_deref(), Some("@some_name"));
        assert_eq!(handle(&json!({ "identifiers": ["tel:+972501234567"] })).as_deref(), Some("+972501234567"));
        assert_eq!(handle(&json!({ "name": "Dana" })), None);
    }

    #[test]
    fn a_search_result_matches_by_exact_user_name() {
        assert!(named(&json!({ "identifiers": ["instagram:Some.Name"] }), "some.name"));
        assert!(named(&json!({ "name": "@some.name" }), "some.name"));
        assert!(!named(&json!({ "identifiers": ["instagram:some.name2"], "name": "Some Name" }), "some.name"));
    }

    #[test]
    fn a_contact_without_a_chat_keeps_its_name() {
        let s = Store::open(":memory:").unwrap();
        s.remember("@whatsapp_5:h", "Dana", Some("mxc://h/a")).unwrap();
        s.remember("@whatsapp_5:h", "Dana L", None).unwrap();
        let sig = crate::media::Signer::new(&["k".repeat(24)]);
        let p = s.person("@whatsapp_5:h", &sig).unwrap();
        assert_eq!(p.name, "Dana L");
        assert!(p.accounts[0].photo.is_some());
    }
}
