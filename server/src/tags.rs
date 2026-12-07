//! People tagged in a message. A bridge writes a tag as a link to the person's Matrix id around the name it
//! knows them by; the plain text keeps only that name. The app gets each tag's place in the text (`label`),
//! the person's name as the owner saved it (else their name in this chat, without the bridge's app suffix)
//! and their small photo, and draws a chip there.

use crate::media::Signer;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Tag {
    /// The words in the message text that stand for this person.
    pub label: String,
    pub user: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub photo: Option<String>,
}

const LINK: &str = "<a href=\"https://matrix.to/#/";
const MAX_TAGS: usize = 40;

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
}

/// "Orla (WA)" -> "Orla": bridges add the app to a ghost's name.
pub fn plain_name(name: &str) -> &str {
    let n = name.trim();
    for suffix in [" (WA)", " (IG)", " (Instagram)", " (TG)", " (Telegram)", " (TikTok)"] {
        if let Some(rest) = n.strip_suffix(suffix) { if !rest.is_empty() { return rest } }
    }
    n
}

/// The `(user, label)` pairs of a message's HTML, in the order they are written.
pub fn links(html: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(at) = rest.find(LINK) {
        rest = &rest[at + LINK.len()..];
        let Some(end) = rest.find('"') else { break };
        let user = unescape(&rest[..end]).replace("%40", "@").replace("%3A", ":");
        let Some(open) = rest.find('>') else { break };
        let Some(close) = rest[open..].find("</a>") else { break };
        let label = unescape(&rest[open + 1..open + close]);
        rest = &rest[open + close..];
        if user.starts_with('@') && user.contains(':') && !label.trim().is_empty() && !label.contains('<') && out.len() < MAX_TAGS {
            out.push((user, label));
        }
    }
    out
}

/// The tags of a message whose shown text is `text`; a tag whose label is not in the text is left out.
pub fn of(c: &Value, text: &str, names: &HashMap<String, String>, people: &HashMap<String, String>,
          photos: &HashMap<String, String>, signer: &Signer) -> Vec<Tag> {
    let Some(html) = c["formatted_body"].as_str() else { return Vec::new() };
    links(html).into_iter().filter_map(|(user, label)| {
        // The shown text may already have lost the bridge's app suffix ("Orla (WA)" is written "Orla").
        let label = if text.contains(label.as_str()) { label } else { plain_name(&label).to_string() };
        if !text.contains(label.as_str()) { return None }
        let name = people.get(&user).map(|n| plain_name(n).to_string())
            .or_else(|| names.get(&user).map(|n| plain_name(n).to_string()))
            .unwrap_or_else(|| plain_name(label.trim_start_matches('@')).to_string());
        let photo = photos.get(&user).and_then(|p| signer.path(p, Some((64, 64))));
        Some(Tag { label, user, name, photo })
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn tagged_people_get_the_owners_name_for_them() {
        let sig = Signer::new(&["k".repeat(24)]);
        let c = json!({ "body": "Orla (WA) Tom &amp; Co hi", "formatted_body":
            "<a href=\"https://matrix.to/#/@whatsapp_1:h\">Orla (WA)</a> <a href=\"https://matrix.to/#/@whatsapp_2:h\">Tom &amp; Co</a> hi \
             <a href=\"https://example.com\">a link</a> <a href=\"https://matrix.to/#/@whatsapp_3:h\">Gone</a>" });
        let names = HashMap::from([("@whatsapp_1:h".to_string(), "Orla (WA)".to_string())]);
        let people = HashMap::from([("@whatsapp_2:h".to_string(), "Tommy".to_string())]);
        let tags = of(&c, "Orla (WA) Tom & Co hi", &names, &people, &HashMap::new(), &sig);
        assert_eq!(tags.len(), 2); // "Gone" is not in the text
        assert_eq!((tags[0].label.as_str(), tags[0].name.as_str()), ("Orla (WA)", "Orla"));
        assert_eq!((tags[1].label.as_str(), tags[1].name.as_str()), ("Tom & Co", "Tommy"));
        let short = of(&c, "Orla Tom & Co hi", &names, &people, &HashMap::new(), &sig);
        assert_eq!((short[0].label.as_str(), short[0].name.as_str()), ("Orla", "Orla"));
        assert!(of(&json!({ "body": "hi" }), "hi", &names, &people, &HashMap::new(), &sig).is_empty());
    }
}
