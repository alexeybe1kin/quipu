//! Settings from the environment, with `server/.env` read first for local development.

use std::{env, fs, net::SocketAddr};

pub struct Config {
    pub listen: SocketAddr,
    pub db: String,
    pub tokens: Vec<String>,
    /// Tokens for AI apps at /mcp (mcp.rs): full access, and reading only. Both empty: /mcp is off.
    pub mcp_tokens: Vec<String>,
    pub mcp_read_tokens: Vec<String>,
    pub mcp_sends_per_min: usize,
    pub matrix_url: String,
    pub matrix_user: String,
    pub matrix_password: String,
    pub origins: Vec<String>,
    pub bridges: Vec<crate::bridges::BridgeConf>,
    /// Where fetched TikTok and Instagram videos are kept, and how to run yt-dlp (optional cookies file for it).
    pub clips_dir: String,
    pub ytdlp: Vec<String>,
    pub ytdlp_cookies: Option<String>,
}

/// Loads `KEY=value` lines from `.env` into the process environment unless already set.
fn load_dotenv() {
    let Ok(text) = fs::read_to_string(".env") else { return };
    for line in text.lines() {
        let line = line.split(" #").next().unwrap_or("").trim();
        if line.starts_with('#') { continue }
        if let Some((k, v)) = line.split_once('=') {
            let (k, v) = (k.trim(), v.trim());
            if !k.is_empty() && env::var_os(k).is_none() {
                // SAFETY: called once at start-up, before any other thread exists.
                unsafe { env::set_var(k, v) };
            }
        }
    }
}

fn need(key: &str) -> Result<String, String> {
    env::var(key).ok().filter(|v| !v.is_empty()).ok_or_else(|| format!("{key} is not set (see server/.env.example)"))
}

fn tokens_in(key: &str) -> Vec<String> {
    env::var(key).unwrap_or_default().split(',').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect()
}

/// An AI app's token must never open the app's own API, nor be both read-only and full.
fn check_mcp_tokens(device: &[String], full: &[String], read: &[String]) -> Result<(), String> {
    if full.iter().chain(read).any(|t| t.len() < 24) { return Err("every QUIPU_MCP_TOKENS and QUIPU_MCP_READ_TOKENS entry must be at least 24 characters".into()) }
    if full.iter().chain(read).any(|t| device.contains(t)) || full.iter().any(|t| read.contains(t)) {
        return Err("QUIPU_TOKENS, QUIPU_MCP_TOKENS and QUIPU_MCP_READ_TOKENS must not share a token".into())
    }
    Ok(())
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        load_dotenv();
        let tokens: Vec<String> = need("QUIPU_TOKENS")?.split(',').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect();
        if tokens.iter().any(|t| t.len() < 24) {
            return Err("every QUIPU_TOKENS entry must be at least 24 characters".into());
        }
        let (mcp_tokens, mcp_read_tokens) = (tokens_in("QUIPU_MCP_TOKENS"), tokens_in("QUIPU_MCP_READ_TOKENS"));
        check_mcp_tokens(&tokens, &mcp_tokens, &mcp_read_tokens)?;
        let origins = env::var("QUIPU_ORIGINS")
            .unwrap_or_else(|_| "http://localhost:1420,http://tauri.localhost,tauri://localhost".into())
            .split(',').map(|o| o.trim().to_string()).filter(|o| !o.is_empty()).collect();
        // A bridge is used when both its provisioning URL and secret are set.
        let mut bridges = Vec::new();
        for (pf, key) in [("wa", "WA"), ("ig", "IG"), ("tg", "TG"), ("tt", "TT")] {
            if let (Ok(url), Ok(secret)) = (env::var(format!("{key}_PROVISION_URL")), env::var(format!("{key}_PROVISION_SECRET"))) {
                if !url.is_empty() && secret.len() >= 16 {
                    bridges.push(crate::bridges::BridgeConf {
                        pf, url: url.trim_end_matches('/').to_string(), secret,
                        hs_token: env::var(format!("{key}_HS_TOKEN")).ok().filter(|t| t.len() >= 16),
                    });
                }
            }
        }
        Ok(Self {
            listen: env::var("QUIPU_LISTEN").unwrap_or_else(|_| "127.0.0.1:8787".into()).parse().map_err(|e| format!("QUIPU_LISTEN: {e}"))?,
            db: env::var("QUIPU_DB").unwrap_or_else(|_| "quipu-server.sqlite".into()),
            tokens,
            mcp_tokens,
            mcp_read_tokens,
            mcp_sends_per_min: env::var("QUIPU_MCP_SENDS_PER_MIN").ok().and_then(|v| v.parse().ok()).unwrap_or(10),
            matrix_url: need("MATRIX_URL")?.trim_end_matches('/').to_string(),
            matrix_user: need("MATRIX_USER")?,
            matrix_password: need("MATRIX_PASSWORD")?,
            origins,
            bridges,
            clips_dir: env::var("QUIPU_CLIPS_DIR").unwrap_or_else(|_| "clips".into()),
            ytdlp: env::var("QUIPU_YTDLP").unwrap_or_else(|_| "yt-dlp".into()).split_whitespace().map(str::to_string).collect(),
            ytdlp_cookies: env::var("QUIPU_YTDLP_COOKIES").ok().filter(|c| !c.is_empty()),
        })
    }
}

/// Compares two secrets in time that does not depend on where they differ.
pub fn same_secret(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() { return false }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::{check_mcp_tokens, same_secret};
    #[test]
    fn mcp_tokens_stay_apart() {
        let t = |c: &str| vec![c.repeat(24)];
        assert!(check_mcp_tokens(&t("a"), &t("b"), &t("c")).is_ok());
        assert!(check_mcp_tokens(&t("a"), &t("a"), &[]).is_err());
        assert!(check_mcp_tokens(&t("a"), &t("b"), &t("b")).is_err());
        assert!(check_mcp_tokens(&t("a"), &["short".into()], &[]).is_err());
    }
    #[test]
    fn compares_secrets() {
        assert!(same_secret("abc", "abc"));
        assert!(!same_secret("abc", "abd"));
        assert!(!same_secret("abc", "abcd"));
    }
}
