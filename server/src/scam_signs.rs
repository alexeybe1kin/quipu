//! The scam check's judgement (pure, so it is tested): what Google found about the photo and what the
//! person wrote, turned into warning signs with weights and a 0-100 risk score, then merged with the AI's
//! judgement when it ran (scam_ai.rs). No sign proves anything: a public figure's or a business's photo is
//! online too. The app says so.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Photo hosts where a found photo usually means a copied one.
const STOCK: &[(&str, &str)] = &[
    ("pinterest.", "Pinterest"), ("shutterstock.", "Shutterstock"), ("istockphoto.", "iStock"), ("gettyimages.", "Getty Images"),
    ("unsplash.", "Unsplash"), ("pexels.", "Pexels"), ("freepik.", "Freepik"), ("depositphotos.", "Depositphotos"),
    ("123rf.", "123RF"), ("alamy.", "Alamy"), ("dreamstime.", "Dreamstime"), ("stock.adobe.", "Adobe Stock"), ("pixabay.", "Pixabay"),
    ("thispersondoesnotexist.", "an AI face generator"), ("generated.photos", "an AI face generator"),
];

/// Words in their first messages, by kind of warning: (title, detail, weight, words).
const TEXT_SIGNS: &[(&str, &str, u32, &[&str])] = &[
    ("Asks about a code", "Scammers ask for the code your app sends you, to take over your account", 30,
        &["verification code", "send me the code", "code you received", "code i sent", "sent you a code", "6-digit", "6 digit", "otp"]),
    ("Talks about money or investing", "Money, crypto or investing early on is the usual goal of a fake profile", 25,
        &["bitcoin", "btc", "usdt", "crypto", "investment", "invest in", "trading", "forex", "profit", "gift card", "western union",
          "moneygram", "wire transfer", "bank account", "cash app", "send money", "loan", "binance"]),
    ("Opens like a known scam", "\"Wrong number\" and \"found your profile\" openers start many romance and investment scams", 15,
        &["wrong number", "sorry to bother", "got your number from", "found your number", "saw your profile", "found your profile"]),
    ("Overseas or uniform story", "Soldiers, oil rigs and doctors abroad are common made-up stories", 15,
        &["deployed", "peacekeeping", "oil rig", "offshore", "military", "un mission", "widow", "widower"]),
    ("Sweet talk from a stranger", "Pet names from someone you never met", 10,
        &["my dear", "hello dear", "hi dear", "sweetheart", "my love", "beautiful lady", "handsome man"]),
    ("Wants to move to another app", "Moving the chat elsewhere gets away from this app's spam checks", 10,
        &["add me on", "text me on", "telegram", "kik", "hangouts", "wechat", "signal app", "line app"]),
    ("Sends links", "A link from a stranger can be phishing", 10, &["http://", "https://", "www.", "bit.ly", "t.me/"]),
];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Sign { pub t: String, pub d: String, pub w: u32 }

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Source { pub url: String, pub title: String, pub site: String, pub full: bool }

/// What happened to the photo search.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum PhotoState { Searched, None, NoKey, Failed }

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Check {
    pub score: u32,
    pub level: String, // "low" | "mid" | "high"
    pub signs: Vec<Sign>,
    pub sources: Vec<Source>,
    pub guess: Option<String>,
    pub entities: Vec<String>,
    pub photo: PhotoState,
    pub at: i64,
    /// True when the AI read the chat too and its judgement is merged in (older saved checks: false).
    #[serde(default)]
    pub ai: bool,
}

/// Google Vision's web detection, cut down to what the check uses.
#[derive(Default, Debug)]
pub struct Found { pub pages: Vec<Source>, pub partial_only: usize, pub guess: Option<String>, pub entities: Vec<String> }

pub fn site_of(url: &str) -> String {
    let host = url.split("://").nth(1).unwrap_or(url).split(['/', '?', '#']).next().unwrap_or("");
    host.trim_start_matches("www.").to_lowercase()
}

/// Reads Vision's `webDetection` object.
pub fn read_vision(web: &Value) -> Found {
    let mut pages: Vec<Source> = web["pagesWithMatchingImages"].as_array().into_iter().flatten().filter_map(|p| {
        let url = p["url"].as_str()?.to_string();
        let full = p["fullMatchingImages"].as_array().is_some_and(|a| !a.is_empty());
        let title = strip_tags(p["pageTitle"].as_str().unwrap_or(""));
        Some(Source { site: site_of(&url), title, full, url })
    }).collect();
    pages.sort_by_key(|p| !p.full); // exact copies first
    let partial_only = pages.iter().filter(|p| !p.full).count();
    let guess = web["bestGuessLabels"][0]["label"].as_str().map(str::to_string).filter(|g| !g.is_empty());
    let entities = web["webEntities"].as_array().into_iter().flatten()
        .filter(|e| e["score"].as_f64().unwrap_or(0.0) >= 0.5)
        .filter_map(|e| e["description"].as_str().map(str::to_string)).take(6).collect();
    Found { pages, partial_only, guess, entities }
}

fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for c in s.chars() {
        match c { '<' => inside = true, '>' => inside = false, _ if !inside => out.push(c), _ => {} }
    }
    out.trim().to_string()
}

/// Scores one person. `photo`: whether they have one, and what the search found.
pub fn judge(texts: &[String], photo: PhotoState, found: Option<Found>, at: i64) -> Check {
    let mut signs = Vec::new();
    let found = found.unwrap_or_default();
    match photo {
        PhotoState::None => signs.push(sign("No profile photo", "Fake accounts often have none", 15)),
        PhotoState::Searched => photo_signs(&found, &mut signs),
        PhotoState::NoKey | PhotoState::Failed => {}
    }
    let text = texts.join("\n").to_lowercase();
    for (t, d, w, words) in TEXT_SIGNS {
        if words.iter().any(|k| has_word(&text, k)) { signs.push(sign(t, d, *w)) }
    }
    let score = signs.iter().map(|s| s.w).sum::<u32>().min(100);
    Check { score, level: level_of(score).into(), signs, sources: found.pages.into_iter().take(12).collect(), guess: found.guess,
        entities: found.entities, photo, at, ai: false }
}

pub fn level_of(score: u32) -> &'static str { if score >= 60 { "high" } else if score >= 25 { "mid" } else { "low" } }

/// Adds the AI's judgement to the rule check: the higher score wins (at most 100), and the AI's signs follow the
/// rule signs, except one whose title a rule sign already has.
pub fn merge_ai(mut c: Check, score: u32, signs: Vec<Sign>) -> Check {
    c.score = c.score.max(score).min(100);
    c.level = level_of(c.score).into();
    for s in signs {
        if !c.signs.iter().any(|o| o.t.eq_ignore_ascii_case(&s.t)) { c.signs.push(s) }
    }
    c.ai = true;
    c
}

fn photo_signs(f: &Found, signs: &mut Vec<Sign>) {
    let full = f.pages.iter().filter(|p| p.full).count();
    if full >= 3 {
        signs.push(sign(&format!("Their photo is on {full} websites"), "Real people's photos are rarely this widely posted. Could also be a public figure", 35));
    } else if full > 0 {
        signs.push(sign(&format!("Their photo is on {} other website{}", full, if full == 1 { "" } else { "s" }),
            "Could be their own public profile, or a copied photo. Check where", 20));
    } else if f.partial_only > 0 {
        signs.push(sign("A similar photo is online", "Parts of it, or an edited copy, appear elsewhere", 10));
    }
    let stock: Vec<&str> = STOCK.iter().filter(|(host, _)| f.pages.iter().any(|p| p.site.contains(host))).map(|(_, n)| *n).collect();
    if let Some(first) = stock.first() {
        let more = if stock.len() > 1 { format!(" and {} more", stock.len() - 1) } else { String::new() };
        signs.push(sign(&format!("Photo found on {first}{more}"), "Photos from photo sites are a classic fake profile", 25));
    }
}

/// `k` in `text`, not inside a longer word ("btc" yes, "subtc" no). Phrases and URLs match as they are.
pub(crate) fn has_word(text: &str, k: &str) -> bool {
    let word = |c: char| c.is_alphanumeric();
    text.match_indices(k).any(|(i, _)| {
        let before = text[..i].chars().next_back();
        let after = text[i + k.len()..].chars().next();
        !before.is_some_and(word) && (!k.chars().last().is_some_and(word) || !after.is_some_and(word))
    })
}

fn sign(t: &str, d: &str, w: u32) -> Sign { Sign { t: t.into(), d: d.into(), w } }

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn texts(t: &[&str]) -> Vec<String> { t.iter().map(|s| s.to_string()).collect() }

    #[test]
    fn a_plain_hello_with_a_unique_photo_is_low() {
        let c = judge(&texts(&["hey, it's Dana from the gym"]), PhotoState::Searched, Some(Found::default()), 1);
        assert_eq!(c.score, 0);
        assert_eq!(c.level, "low");
    }

    #[test]
    fn a_stock_photo_and_crypto_talk_is_high() {
        let web = json!({
            "pagesWithMatchingImages": [
                { "url": "https://www.pinterest.com/pin/1", "pageTitle": "<b>Pretty</b> girl", "fullMatchingImages": [{ "url": "x" }] },
                { "url": "https://shutterstock.com/a", "pageTitle": "Model", "fullMatchingImages": [{ "url": "y" }] },
                { "url": "https://blog.example/b", "pageTitle": "b", "partialMatchingImages": [{ "url": "z" }] },
                { "url": "https://news.example/c", "fullMatchingImages": [{ "url": "w" }] }
            ],
            "bestGuessLabels": [{ "label": "model" }],
            "webEntities": [{ "description": "Jane Model", "score": 0.9 }, { "description": "Smile", "score": 0.2 }]
        });
        let c = judge(&texts(&["Hello dear, sorry wrong number", "I make good profit trading USDT"]), PhotoState::Searched, Some(read_vision(&web)), 1);
        assert_eq!(c.level, "high");
        assert_eq!(c.score, 100);
        assert!(c.signs.iter().any(|s| s.t == "Their photo is on 3 websites"));
        assert!(c.signs.iter().any(|s| s.t == "Photo found on Pinterest and 1 more"));
        assert_eq!(c.sources[0].title, "Pretty girl");
        assert_eq!(c.sources[0].site, "pinterest.com");
        assert!(!c.sources[3].full, "exact copies are listed first");
        assert_eq!(c.guess.as_deref(), Some("model"));
        assert_eq!(c.entities, vec!["Jane Model"]);
    }

    #[test]
    fn no_photo_counts_and_no_key_does_not() {
        assert_eq!(judge(&[], PhotoState::None, None, 1).score, 15);
        assert_eq!(judge(&[], PhotoState::NoKey, None, 1).score, 0);
    }

    #[test]
    fn the_ai_judgement_merges_into_the_rule_check() {
        let rule = judge(&texts(&["hello dear"]), PhotoState::None, None, 1); // 25: no photo + sweet talk
        assert_eq!((rule.score, rule.level.as_str(), rule.ai), (25, "mid", false));
        let ai = vec![sign("Sweet talk from a stranger", "dup", 10), sign("Asks to invest", "Crypto pitch", 40)];
        let c = merge_ai(rule.clone(), 70, ai);
        assert_eq!((c.score, c.level.as_str(), c.ai), (70, "high", true));
        assert_eq!(c.signs.len(), 3, "a title the rules already have is not repeated");
        assert_eq!(c.signs[2].t, "Asks to invest");
        let low = merge_ai(rule, 5, vec![]);
        assert_eq!((low.score, low.level.as_str()), (25, "mid"), "the higher score wins");
        assert_eq!(merge_ai(judge(&[], PhotoState::None, None, 1), 100, vec![sign("x", "y", 40)]).score, 100);
    }

    #[test]
    fn words_match_whole() {
        assert!(has_word("buy btc now", "btc"));
        assert!(!has_word("subtcx", "btc"));
        assert!(has_word("see https://x.y", "https://"));
        assert!(!has_word("i love kiking", "kik"));
        assert!(has_word("my number is on telegram.", "telegram"));
    }
}
