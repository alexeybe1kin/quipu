//! Maigret (open source, MIT): asks a few hundred sites whether a public profile with a user name exists and
//! reads the name each profile shows. Run as its own program, like yt-dlp; when it is not installed the look up
//! still works with the server's own short list of sites.

use serde_json::Value;
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;

/// The most visited sites Maigret knows; more takes longer and adds little.
const TOP_SITES: &str = "500";
const SITE_TIMEOUT: &str = "8";
const RUN_LIMIT: Duration = Duration::from_secs(150);
const MAX_FOUND: usize = 60;

/// One account Maigret says exists.
#[derive(Debug, PartialEq)]
pub struct Found { pub site: String, pub url: String, pub title: String }

/// The accounts in Maigret's "simple" JSON report, most visited sites first.
pub fn read_report(report: &Value) -> Vec<Found> {
    let mut rows: Vec<(u64, Found)> = report.as_object().into_iter().flatten().filter_map(|(site, v)| {
        if v["status"]["status"].as_str() != Some("Claimed") || v["is_similar"].as_bool() == Some(true) { return None }
        let url = v["url_user"].as_str().filter(|u| u.starts_with("https://") || u.starts_with("http://"))?;
        let ids = &v["status"]["ids"];
        let title = ["fullname", "name", "username"].iter().find_map(|k| ids[*k].as_str()).unwrap_or_default();
        Some((v["rank"].as_u64().filter(|r| *r > 0).unwrap_or(u64::MAX), Found { site: site.clone(), url: url.into(), title: title.chars().take(90).collect() }))
    }).collect();
    rows.sort_by_key(|r| r.0);
    rows.into_iter().map(|r| r.1).take(MAX_FOUND).collect()
}

/// Runs Maigret for one user name (already checked by `lookup::clean_handle`). Err when it is missing or fails.
pub async fn run(handle: &str) -> Result<Vec<Found>, String> {
    let prog = std::env::var("QUIPU_MAIGRET").unwrap_or_else(|_| "maigret".into());
    let dir = std::env::temp_dir().join(format!("quipu-maigret-{}-{}", std::process::id(), crate::when::now_ms()));
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let mut cmd = Command::new(prog);
    cmd.args(["--top-sites", TOP_SITES, "--timeout", SITE_TIMEOUT, "--no-color", "--no-progressbar", "--no-recursion", "--json", "simple", "--folderoutput"])
        .arg(&dir).arg("--").arg(handle).current_dir(&dir).kill_on_drop(true).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    let out = async {
        let mut child = cmd.spawn().map_err(|e| format!("could not start maigret: {e}"))?;
        let status = tokio::time::timeout(RUN_LIMIT, child.wait()).await.map_err(|_| "maigret took too long".to_string())?.map_err(|e| e.to_string())?;
        if !status.success() { return Err(format!("maigret: {status}")) }
        let mut files = tokio::fs::read_dir(&dir).await.map_err(|e| e.to_string())?;
        while let Some(f) = files.next_entry().await.map_err(|e| e.to_string())? {
            if f.path().extension().is_some_and(|x| x == "json") {
                let bytes = tokio::fs::read(f.path()).await.map_err(|e| e.to_string())?;
                return serde_json::from_slice::<Value>(&bytes).map(|v| read_report(&v)).map_err(|e| e.to_string());
            }
        }
        Ok(Vec::new()) // no report: nothing found
    }.await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_claimed_accounts_by_rank() {
        let report = json!({
            "Forum": { "url_user": "https://forum.example/u/dana", "rank": 900, "status": { "status": "Claimed", "ids": {} } },
            "SoundCloud": { "url_user": "https://soundcloud.com/dana", "rank": 70, "is_similar": false, "status": { "status": "Claimed", "ids": { "username": "dana", "fullname": "Dana K" } } },
            "Gone": { "url_user": "https://gone.example/dana", "rank": 5, "status": { "status": "Available" } },
            "Alike": { "url_user": "https://alike.example/dana", "rank": 6, "is_similar": true, "status": { "status": "Claimed" } },
            "Odd": { "url_user": "javascript:alert(1)", "rank": 1, "status": { "status": "Claimed" } },
        });
        assert_eq!(read_report(&report), vec![
            Found { site: "SoundCloud".into(), url: "https://soundcloud.com/dana".into(), title: "Dana K".into() },
            Found { site: "Forum".into(), url: "https://forum.example/u/dana".into(), title: String::new() },
        ]);
        assert!(read_report(&json!([])).is_empty());
    }
}
