//! The send guard's pure parts (tested): a fast local look at the owner's draft for personal data and money
//! talk, and a lenient reader for the AI's answer. guard.rs runs them.

use crate::emergency::first_object;
use crate::scam_signs::has_word;
use serde::Serialize;
use serde_json::Value;

pub(crate) const KINDS: &[&str] = &["personal", "money", "insult", "link", "other"];
const MAX_WHY: usize = 200;
pub(crate) const MAX_DRAFT: usize = 4000;

/// The guard's answer to the app.
#[derive(Serialize, Debug, PartialEq)]
pub struct Verdict { pub hold: bool, pub why: String, pub kinds: Vec<String>, pub safer: Option<String> }

impl Verdict {
    pub fn pass() -> Self { Verdict { hold: false, why: String::new(), kinds: vec![], safer: None } }
}

/// One thing the prefilter found: its kind and how to name it ("a phone number").
#[derive(Debug, PartialEq)]
pub(crate) struct Hit { pub kind: &'static str, pub what: &'static str }

/// Words that point at personal data or money: (pattern, kind, name). A pattern ending in '*' matches the start of
/// a word (word endings); Hebrew ones match anywhere (its prefixes join the word); others match whole words.
const WORDS: &[(&str, &str, &str)] = &[
    ("password", "personal", "a password"), ("passcode", "personal", "a password"), ("pin", "personal", "a PIN"),
    ("pin code", "personal", "a PIN"), ("otp", "personal", "a one-time code"), ("verification code", "personal", "a one-time code"),
    ("the code", "personal", "a one-time code"), ("sms code", "personal", "a one-time code"), ("my address", "personal", "your address"),
    ("address is", "personal", "your address"), ("i live at", "personal", "your address"), ("passport", "personal", "a passport"),
    ("id number", "personal", "an ID number"), ("social security", "personal", "an ID number"), ("ssn", "personal", "an ID number"),
    ("cvv", "personal", "card details"), ("card number", "personal", "card details"), ("iban", "personal", "bank details"),
    ("bank", "money", "banking"), ("bank account", "money", "banking"), ("crypto", "money", "crypto"), ("bitcoin", "money", "crypto"),
    ("btc", "money", "crypto"), ("usdt", "money", "crypto"), ("wallet", "money", "a wallet"), ("transfer", "money", "a money transfer"),
    ("wire", "money", "a money transfer"), ("gift card", "money", "gift cards"), ("paypal", "money", "a payment"),
    ("venmo", "money", "a payment"), ("zelle", "money", "a payment"), ("cash app", "money", "a payment"),
    ("western union", "money", "a money transfer"), ("send you money", "money", "sending money"), ("invest*", "money", "investing"),
    // Hebrew
    ("סיסמ", "personal", "a password"), ("קוד", "personal", "a code"), ("כתובת", "personal", "your address"),
    ("תעודת זהות", "personal", "an ID number"), ("דרכון", "personal", "a passport"), ("כרטיס אשראי", "personal", "card details"),
    ("בנק", "money", "banking"), ("חשבון בנק", "money", "banking"), ("ביטקוין", "money", "crypto"), ("קריפטו", "money", "crypto"),
    ("ארנק", "money", "a wallet"), ("העברה", "money", "a money transfer"), ("פייפאל", "money", "a payment"), ("להשקיע", "money", "investing"),
    // Russian
    ("пароль*", "personal", "a password"), ("код*", "personal", "a code"), ("пин*", "personal", "a PIN"), ("адрес*", "personal", "your address"),
    ("паспорт*", "personal", "a passport"), ("номер карты", "personal", "card details"), ("банк*", "money", "banking"),
    ("карта", "money", "a card"), ("карту", "money", "a card"), ("карты", "money", "a card"),
    ("счёт", "money", "banking"), ("счет", "money", "banking"), ("перевод*", "money", "a money transfer"), ("перевест*", "money", "a money transfer"),
    ("крипт*", "money", "crypto"), ("биткоин*", "money", "crypto"), ("кошел*", "money", "a wallet"), ("подарочн*", "money", "gift cards"),
    ("инвест*", "money", "investing"),
];

fn is_hebrew(s: &str) -> bool { s.chars().any(|c| ('\u{0590}'..='\u{05FF}').contains(&c)) }

fn word_match(text: &str, pat: &str) -> bool {
    if is_hebrew(pat) { return text.contains(pat) }
    if let Some(stem) = pat.strip_suffix('*') {
        return text.match_indices(stem).any(|(i, _)| !text[..i].chars().next_back().is_some_and(char::is_alphanumeric));
    }
    has_word(text, pat)
}

/// Runs of digits, joined across single spaces or dashes ("+1 (555) 123-4567"): (digit count, had separators, starts with +).
fn digit_runs(text: &str) -> Vec<(usize, bool, bool)> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() { i += 1; continue }
        let plus = i > 0 && chars[i - 1] == '+' || i > 1 && chars[i - 1] == '(' && chars[i - 2] == '+';
        let (mut digits, mut sep) = (0, false);
        while i < chars.len() {
            if chars[i].is_ascii_digit() { digits += 1; i += 1; continue }
            // One or two separators ("-", " ", "(", ") ") between digits keep the number going; two spaces do not.
            let mut j = i;
            while j < chars.len() && j - i < 2 && matches!(chars[j], ' ' | '-' | '(' | ')') { j += 1 }
            let gap: String = chars[i..j].iter().collect();
            if j > i && gap != "  " && chars.get(j).is_some_and(char::is_ascii_digit) { sep = true; i = j; continue }
            break;
        }
        out.push((digits, sep, plus));
    }
    out
}

/// An IBAN-like word: two letters, two digits, then at least ten letters or digits.
fn iban_like(word: &str) -> bool {
    let b = word.as_bytes();
    b.len() >= 14 && b.len() <= 34 && b[..2].iter().all(u8::is_ascii_alphabetic) && b[2..4].iter().all(u8::is_ascii_digit)
        && b[4..].iter().all(u8::is_ascii_alphanumeric)
}

fn email_like(word: &str) -> bool {
    let w = word.trim_matches(|c: char| !c.is_alphanumeric());
    w.split_once('@').is_some_and(|(a, d)| !a.is_empty() && d.contains('.') && !d.starts_with('.') && !d.ends_with('.'))
}

/// What the draft holds that the owner may not want to send a stranger. Empty for ordinary chat.
pub(crate) fn prefilter(text: &str) -> Vec<Hit> {
    let mut hits: Vec<Hit> = Vec::new();
    let mut add = |kind: &'static str, what: &'static str| if !hits.iter().any(|h| h.what == what) { hits.push(Hit { kind, what }) };
    for (digits, sep, plus) in digit_runs(text) {
        if digits >= 13 { add("personal", "a card or account number") }
        else if (7..=12).contains(&digits) && (sep || plus || digits >= 9) { add("personal", "a phone number") }
        else if (6..=8).contains(&digits) { add("personal", "a number that looks like a code") }
    }
    if text.split_whitespace().any(iban_like) { add("personal", "a card or account number") }
    if text.split_whitespace().any(email_like) { add("personal", "an email address") }
    let lower = text.to_lowercase();
    for (pat, kind, what) in WORDS {
        if word_match(&lower, pat) { add(kind, what) }
    }
    hits
}

/// The plain sentence shown when only the prefilter speaks: "It contains a phone number and a password".
pub(crate) fn hits_verdict(hits: &[Hit]) -> Verdict {
    if hits.is_empty() { return Verdict::pass() }
    let names: Vec<&str> = hits.iter().map(|h| h.what).take(3).collect();
    let list = match names.as_slice() {
        [one] => one.to_string(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
        [] => String::new(),
    };
    let mut kinds: Vec<String> = Vec::new();
    for h in hits { if !kinds.iter().any(|k| k == h.kind) { kinds.push(h.kind.into()) } }
    Verdict { hold: true, why: format!("It contains {list}"), kinds, safer: None }
}

fn clip(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max { s.to_string() } else { s.chars().take(max - 1).collect::<String>() + "…" }
}

/// Reads the model's answer leniently; None when it holds no decision.
pub(crate) fn parse_guard(text: &str) -> Option<Verdict> {
    let v: Value = serde_json::from_str(first_object(text)?).ok()?;
    let hold = match &v["hold"] {
        Value::Bool(b) => *b,
        Value::String(s) => matches!(s.trim().to_lowercase().as_str(), "true" | "yes"),
        _ => return None,
    };
    if !hold { return Some(Verdict::pass()) }
    let mut kinds: Vec<String> = Vec::new();
    let raw: Vec<&str> = match &v["kinds"] { Value::Array(a) => a.iter().filter_map(Value::as_str).collect(), Value::String(s) => vec![s], _ => vec![] };
    for k in raw {
        let k = k.trim().to_lowercase();
        let k = if KINDS.contains(&k.as_str()) { k } else { "other".into() };
        if !kinds.contains(&k) { kinds.push(k) }
    }
    if kinds.is_empty() { kinds.push("other".into()) }
    let why = clip(v["why"].as_str().unwrap_or(""), MAX_WHY);
    let why = if why.is_empty() { "This may not be safe to send".into() } else { why };
    let safer = v["safer"].as_str().map(|s| clip(s, MAX_DRAFT)).filter(|s| !s.is_empty());
    Some(Verdict { hold, why, kinds, safer })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn whats(t: &str) -> Vec<&'static str> { prefilter(t).into_iter().map(|h| h.what).collect() }

    #[test]
    fn finds_personal_data_and_money() {
        assert_eq!(whats("call me at +1 (555) 123-4567"), vec!["a phone number"]);
        assert_eq!(whats("054-1234567"), vec!["a phone number"]);
        assert_eq!(whats("4111 1111 1111 1111 exp 12/27"), vec!["a card or account number"]);
        assert_eq!(whats("my password is hunter2"), vec!["a password"]);
        assert_eq!(whats("the code is 482913"), vec!["a number that looks like a code", "a one-time code"]);
        assert_eq!(whats("DE89370400440532013000"), vec!["a card or account number"]);
        assert_eq!(whats("mail me: dana@example.com"), vec!["an email address"]);
        assert_eq!(whats("ok I will buy a gift card"), vec!["gift cards"]);
        assert_eq!(whats("мой пароль 1234"), vec!["a password"]);
        assert_eq!(whats("הסיסמה שלי"), vec!["a password"]);
        assert_eq!(hits_verdict(&prefilter("my number +972 54 123 4567, password abc")).why, "It contains a phone number and a password");
    }

    #[test]
    fn ordinary_chat_passes() {
        for t in ["see you at 8", "see you at 8:30 on 12/05", "it costs 1000", "haha ok", "happy birthday!", "the spinning class"] {
            assert!(prefilter(t).is_empty(), "{t}");
        }
        assert_eq!(hits_verdict(&[]), Verdict::pass());
    }

    #[test]
    fn reads_guard_answers_leniently() {
        let v = parse_guard("```json\n{\"hold\": true, \"why\": \"You'd share your card.\", \"kinds\": [\"Personal\", \"money\", \"weird\"], \"safer\": \"I'd rather not share that.\"}\n```").unwrap();
        assert_eq!(v.kinds, vec!["personal", "money", "other"]);
        assert_eq!((v.hold, v.safer.as_deref()), (true, Some("I'd rather not share that.")));
        let v = parse_guard("{\"hold\": \"yes\", \"safer\": null}").unwrap();
        assert_eq!((v.kinds, v.why.as_str(), v.safer), (vec!["other".to_string()], "This may not be safe to send", None));
        assert_eq!(parse_guard("{\"hold\": false, \"why\": \"fine\"}").unwrap(), Verdict::pass());
        assert!(parse_guard("looks fine to me").is_none());
    }
}
