//! Which model answers Ask AI: Ollama on this computer (the default), or any provider that speaks the OpenAI chat API
//! (OpenAI, OpenRouter, Anthropic, Google Gemini, Groq, DeepSeek, or a custom address such as a local proxy).
//! The owner picks it in Settings > AI. The API key is kept in the server's database and never sent back to the app;
//! changing the provider or its address drops the saved key, so a key only ever goes to the host it was made for.

use crate::App;
use crate::api::{Res, bad, internal};
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Duration;

const CONF_KEY: &str = "ai_conf";
const MAX_KEY: usize = 400;
const MAX_MODEL: usize = 120;
const MAX_URL: usize = 300;
const LIST_LIMIT: Duration = Duration::from_secs(20);
/// How far back Ask AI reads, in days (0 = everything), and how much it reads per question.
pub const DAYS: &[u32] = &[1, 7, 30, 90, 365, 0];
pub const SIZES: &[&str] = &["small", "medium", "large"];
/// Ollama's window (tokens), the same for every feature: Ollama loads the model again whenever it changes.
pub const LOCAL_CTX: u32 = 4096;
fn default_days() -> u32 { 30 }
fn default_size() -> String { "medium".into() }

/// A provider the app offers: id, name, OpenAI-style base address, a model to start with, whether it needs a key.
pub struct Provider { pub id: &'static str, pub name: &'static str, pub url: &'static str, pub model: &'static str, pub key: bool }

pub const PROVIDERS: &[Provider] = &[
    Provider { id: "ollama", name: "This computer (Ollama)", url: "http://127.0.0.1:11434", model: "qwen2.5:3b", key: false },
    Provider { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", model: "", key: true },
    Provider { id: "anthropic", name: "Anthropic (Claude)", url: "https://api.anthropic.com/v1", model: "claude-haiku-5-5", key: true },
    Provider { id: "gemini", name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "", key: true },
    Provider { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", model: "openrouter/auto", key: true },
    Provider { id: "groq", name: "Groq", url: "https://api.groq.com/openai/v1", model: "", key: true },
    Provider { id: "deepseek", name: "DeepSeek", url: "https://api.deepseek.com/v1", model: "deepseek-chat", key: true },
    Provider { id: "custom", name: "Other (OpenAI-compatible address)", url: "", model: "", key: false },
];

fn provider(id: &str) -> Option<&'static Provider> { PROVIDERS.iter().find(|p| p.id == id) }

/// The saved choice. `key` stays on the server. `days` and `size` came later, so older saved JSON gets defaults.
#[derive(Serialize, Deserialize, Clone)]
pub struct Conf {
    pub provider: String, pub url: String, pub model: String, #[serde(default)] pub key: String,
    #[serde(default = "default_days")] pub days: u32,
    #[serde(default = "default_size")] pub size: String,
}

impl Conf {
    /// Ollama on this computer; QUIPU_AI_URL / QUIPU_AI_MODEL still set its address and model.
    fn local() -> Self {
        let p = &PROVIDERS[0];
        Conf {
            provider: p.id.into(),
            url: std::env::var("QUIPU_AI_URL").unwrap_or_else(|_| p.url.into()),
            model: std::env::var("QUIPU_AI_MODEL").unwrap_or_else(|_| p.model.into()),
            key: String::new(),
            days: default_days(),
            size: default_size(),
        }
    }
    pub fn is_local(&self) -> bool { self.provider == "ollama" }
    /// The provider wants a key and none is saved, so nothing can be asked yet.
    pub fn missing_key(&self) -> bool { self.key.is_empty() && provider(&self.provider).is_some_and(|p| p.key) }
    /// A model can be asked: a key where one is needed, a model and an address.
    pub fn ready(&self) -> bool { !self.missing_key() && !self.model.trim().is_empty() && !self.url.is_empty() }
    pub fn name(&self) -> String {
        if self.provider == "custom" { host(&self.url) } else { provider(&self.provider).map(|p| p.name.to_string()).unwrap_or_default() }
    }
}

fn host(url: &str) -> String { url.split("://").nth(1).unwrap_or(url).split('/').next().unwrap_or(url).to_string() }

pub fn load(app: &App) -> Conf {
    app.store().get(CONF_KEY).ok().flatten().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_else(Conf::local)
}

/// What the app sees: never the key itself.
#[derive(Serialize)]
struct View { provider: String, name: String, url: String, model: String, #[serde(rename = "hasKey")] has_key: bool, local: bool,
    days: u32, size: String, providers: Vec<ProviderView> }
#[derive(Serialize)]
struct ProviderView { id: &'static str, name: &'static str, url: &'static str, model: &'static str, key: bool }

fn view(c: &Conf) -> View {
    View { provider: c.provider.clone(), name: c.name(), url: c.url.clone(), model: c.model.clone(), has_key: !c.key.is_empty(),
        local: c.is_local(), days: c.days, size: c.size.clone(), providers: PROVIDERS.iter().map(|p| ProviderView { id: p.id, name: p.name, url: p.url, model: p.model, key: p.key }).collect() }
}

#[derive(Deserialize)]
struct Patch { provider: String, #[serde(default)] url: Option<String>, model: String, #[serde(default)] key: Option<String>,
    #[serde(default)] days: Option<u32>, #[serde(default)] size: Option<String>,
    /// Forget the saved key (Settings > Keys > Remove). Ask AI then answers only after a new key is saved.
    #[serde(default, rename = "removeKey")] remove_key: bool }

/// Checks a change and merges it into the saved choice (pure, so it can be tested).
fn apply(old: &Conf, p: Patch) -> Result<Conf, &'static str> {
    let prov = provider(&p.provider).ok_or("Unknown provider")?;
    let url = if prov.id == "custom" || prov.id == "ollama" {
        let given = p.url.map(|u| u.trim().trim_end_matches('/').to_string()).filter(|u| !u.is_empty());
        given.unwrap_or_else(|| if prov.id == "ollama" { Conf::local().url } else { String::new() })
    } else { prov.url.to_string() };
    if url.len() > MAX_URL || !(url.starts_with("https://") || url.starts_with("http://")) { return Err("Give an address starting with https:// or http://") }
    let model = p.model.trim().to_string();
    if model.is_empty() || model.len() > MAX_MODEL { return Err("Pick a model") }
    // A key only ever goes to the host it was saved for: a new provider or address starts without one.
    let same_place = old.provider == prov.id && old.url == url;
    let key = if p.remove_key { String::new() } else { match p.key.map(|k| k.trim().to_string()) {
        Some(k) if k.len() > MAX_KEY => return Err("That key is too long"),
        Some(k) if k.is_empty() && same_place => old.key.clone(), // an empty field keeps the saved key
        Some(k) => k,
        None if same_place => old.key.clone(),
        None => String::new(),
    } };
    if prov.key && key.is_empty() && !p.remove_key { return Err("Paste the API key from your provider") }
    // Missing = keep what was saved.
    let days = p.days.unwrap_or(old.days);
    if !DAYS.contains(&days) { return Err("Pick how far back AI reads: 1, 7, 30, 90 or 365 days, or everything") }
    let size = p.size.map(|s| s.trim().to_lowercase()).unwrap_or_else(|| old.size.clone());
    if !SIZES.contains(&size.as_str()) { return Err("Pick how much AI reads: small, medium or large") }
    Ok(Conf { provider: prov.id.into(), url, model, key, days, size })
}

async fn get_conf(State(app): State<Arc<App>>) -> Json<View> { Json(view(&load(&app))) }

async fn put_conf(State(app): State<Arc<App>>, Json(p): Json<Patch>) -> Res<Json<View>> {
    let next = apply(&load(&app), p).map_err(bad)?;
    app.store().set(CONF_KEY, &serde_json::to_string(&next).map_err(internal)?).map_err(internal)?;
    tracing::info!("ai: answers now come from {} ({})", next.name(), next.model);
    Ok(Json(view(&next)))
}

fn gateway(msg: String) -> (StatusCode, String) { (StatusCode::BAD_GATEWAY, msg) }

/// The models the saved provider offers (also a quick check that the key works).
async fn models(State(app): State<Arc<App>>) -> Res<Json<Vec<String>>> {
    let c = load(&app);
    let http = reqwest::Client::builder().timeout(LIST_LIMIT).build().map_err(internal)?;
    let req = if c.is_local() { http.get(format!("{}/api/tags", c.url)) } else { authed(http.get(format!("{}/models", c.url)), &c) };
    let res = req.send().await.map_err(|e| { tracing::warn!("ai models: {}", e.without_url()); gateway(format!("Couldn't reach {}", c.name())) })?;
    if !res.status().is_success() { return Err(gateway(refusal(res.status().as_u16(), &c.name()))) }
    let v: serde_json::Value = res.json().await.map_err(|_| gateway(format!("{} sent a list Quipu can't read", c.name())))?;
    let (list, field) = if c.is_local() { (&v["models"], "name") } else { (&v["data"], "id") };
    let mut ids: Vec<String> = list.as_array().map(|a| a.iter().filter_map(|m| m[field].as_str().map(str::to_string)).collect()).unwrap_or_default();
    ids.sort();
    Ok(Json(ids))
}

/// Adds the key the way the provider expects it (Anthropic also wants its own headers).
pub fn authed(req: reqwest::RequestBuilder, c: &Conf) -> reqwest::RequestBuilder {
    if c.key.is_empty() { return req }
    let req = req.bearer_auth(&c.key);
    if c.provider == "anthropic" { req.header("x-api-key", &c.key).header("anthropic-version", "2023-06-01") } else { req }
}

/// A short reason for a refused request, in the owner's words.
pub fn refusal(status: u16, name: &str) -> String {
    match status {
        401 | 403 => format!("{name} refused the API key. Check it in Settings > AI"),
        404 => format!("{name} doesn't know that model. Pick another in Settings > AI"),
        402 | 429 => format!("{name} says the limit or credit is used up. Try later or check your account"),
        _ => format!("{name} answered with an error ({status}). Try again"),
    }
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/ai/config", get(get_conf).put(put_conf)).route("/v1/ai/models", get(models))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn patch(provider: &str, model: &str, key: Option<&str>, url: Option<&str>) -> Patch {
        Patch { provider: provider.into(), model: model.into(), key: key.map(str::to_string), url: url.map(str::to_string), days: None, size: None, remove_key: false }
    }

    #[test]
    fn range_and_size_are_kept_checked_and_loaded_from_old_json() {
        let old: Conf = serde_json::from_str(r#"{"provider":"groq","url":"https://api.groq.com/openai/v1","model":"m","key":"k"}"#).unwrap();
        assert_eq!((old.days, old.size.as_str()), (30, "medium"), "older saved JSON gets the defaults");
        let set = apply(&old, Patch { days: Some(7), size: Some("Large".into()), ..patch("groq", "m", None, None) }).unwrap();
        assert_eq!((set.days, set.size.as_str(), set.key.as_str()), (7, "large", "k"));
        let kept = apply(&set, patch("groq", "other", None, None)).unwrap();
        assert_eq!((kept.days, kept.size.as_str()), (7, "large"), "missing = keep");
        assert_eq!(apply(&set, Patch { days: Some(0), ..patch("groq", "m", None, None) }).unwrap().days, 0, "0 = everything");
        assert!(apply(&set, Patch { days: Some(3), ..patch("groq", "m", None, None) }).is_err());
        assert!(apply(&set, Patch { size: Some("huge".into()), ..patch("groq", "m", None, None) }).is_err());
        let gone = apply(&set, Patch { remove_key: true, ..patch("groq", "m", Some("new"), None) }).unwrap();
        assert!(gone.key.is_empty() && gone.provider == "groq" && gone.days == set.days, "Remove forgets the key, keeps the rest");
        let v = serde_json::to_value(view(&set)).unwrap();
        assert_eq!((v["days"].as_u64(), v["size"].as_str()), (Some(7), Some("large")));
        assert!(v.get("key").is_none() && !v.to_string().contains("\"k\""), "the key never leaves the server");
    }

    #[test]
    fn a_key_never_follows_a_new_provider_or_address() {
        let groq = apply(&Conf::local(), patch("groq", "llama", Some("gsk-1"), None)).unwrap();
        assert_eq!(groq.url, "https://api.groq.com/openai/v1");
        assert_eq!(apply(&groq, patch("groq", "other", None, None)).unwrap().key, "gsk-1", "same provider keeps the key");
        assert_eq!(apply(&groq, patch("groq", "other", Some(""), None)).unwrap().key, "gsk-1", "an empty field keeps it too");
        assert!(apply(&groq, patch("openai", "gpt", None, None)).is_err(), "a new provider needs its own key");
        let custom = apply(&groq, patch("custom", "m", None, Some("http://127.0.0.1:3001/v1/"))).unwrap();
        assert!(custom.key.is_empty(), "a new address starts without a key");
        assert_eq!(custom.url, "http://127.0.0.1:3001/v1");
        let moved = apply(&Conf { key: "k".into(), ..custom.clone() }, patch("custom", "m", None, Some("http://other/v1"))).unwrap();
        assert!(moved.key.is_empty(), "moving the address drops the key");
    }

    #[test]
    fn checks_what_is_saved() {
        assert!(apply(&Conf::local(), patch("nope", "m", None, None)).is_err());
        assert!(apply(&Conf::local(), patch("custom", "m", None, Some("file:///etc"))).is_err());
        assert!(apply(&Conf::local(), patch("openai", " ", Some("k"), None)).is_err());
        assert!(apply(&Conf::local(), patch("ollama", "qwen2.5:3b", None, None)).unwrap().is_local());
        assert_eq!(refusal(401, "Groq"), "Groq refused the API key. Check it in Settings > AI");
        assert_eq!(host("https://api.example.com/v1"), "api.example.com");
    }
}
