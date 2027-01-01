//! The feed on Android: a second WebView laid over the page's Feed box, run by gen/android/.../FeedPlugin.kt. It is a
//! plain WebView with no way to call Quipu, and it gets its rules (sites, allowed hosts, script) from here.

use super::{HOSTS, SCRIPT, allowed, site_url};
use serde_json::{Value, json};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, State, Url, Wry};

pub struct Feed(PluginHandle<Wry>);

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("feed")
        .setup(|app, api| {
            app.manage(Feed(api.register_android_plugin("dev.quipu.app", "FeedPlugin")?));
            Ok(())
        })
        .build()
}

impl Feed {
    async fn call(&self, command: &str, args: Value) -> Result<Value, String> {
        self.0.run_mobile_plugin_async(command, args).await.map_err(|e| e.to_string())
    }
}

/// TikTok's page for phones shows no feed, only "Open app", so its site for computers is asked for; that one fits a
/// phone's width too. Instagram's page for phones has the reels.
fn as_computer(site: u8) -> bool {
    site_url(site).contains("tiktok.com")
}

/// Shows the feed over a box of the page, creating it the first time. The box is in parts of the page's width and
/// height (0 to 1), so neither the screen's density nor the interface size matters.
#[tauri::command]
pub async fn feed_show(feed: State<'_, Feed>, site: u8, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let args = json!({ "url": site_url(site), "computer": as_computer(site), "hosts": HOSTS, "script": SCRIPT, "x": x, "y": y, "w": w, "h": h });
    feed.call("show", args).await.map(drop)
}

/// Hides the feed and stops its video.
#[tauri::command]
pub async fn feed_hide(feed: State<'_, Feed>) -> Result<(), String> {
    feed.call("hide", json!({})).await.map(drop)
}

/// Opens TikTok (0) or Instagram (1) in the feed.
#[tauri::command]
pub async fn feed_site(feed: State<'_, Feed>, site: u8) -> Result<(), String> {
    feed.call("open", json!({ "url": site_url(site), "computer": as_computer(site) })).await.map(drop)
}

/// The link of the video on screen; None when there is none. The page made it, so it is checked like any address.
#[tauri::command]
pub async fn feed_save(feed: State<'_, Feed>) -> Result<Option<String>, String> {
    let answer = feed.call("save", json!({})).await?;
    Ok(answer["link"].as_str().filter(|l| l.parse::<Url>().is_ok_and(|u| allowed(&u))).map(str::to_string))
}

/// The phone's Back: goes one page back inside the feed. False when it was on its first page.
#[tauri::command]
pub async fn feed_back(feed: State<'_, Feed>) -> Result<bool, String> {
    Ok(feed.call("back", json!({})).await?["went"].as_bool().unwrap_or(false))
}
