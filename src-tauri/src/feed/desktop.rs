//! The feed on the desktop: a child webview over the right pane. The page cannot call Quipu: "Save for…" makes it ask for
//! a `save.quipu.invalid` address, which is caught here, never loaded, and handed to the app as a `feed-save` event.

use super::{SCRIPT, allowed, site_url};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

const LABEL: &str = "feed";
/// The address the Save button asks for: `.invalid` never resolves, and the request is caught before it is sent.
const SAVE_HOST: &str = "save.quipu.invalid";

/// The link a save address carries, when it is a TikTok or Instagram link.
fn saved_link(u: &Url) -> Option<String> {
    let link = u.query_pairs().find(|(k, _)| k == "url")?.1.to_string();
    let parsed = Url::parse(&link).ok()?;
    allowed(&parsed).then_some(link)
}

/// Shows the feed over the given area of the main window (logical pixels), creating it the first time.
#[tauri::command]
pub async fn feed_show(app: AppHandle, site: u8, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let pos = LogicalPosition::new(x, y);
    let size = LogicalSize::new(w.max(1.0), h.max(1.0));
    if let Some(v) = app.get_webview(LABEL) {
        v.set_position(pos).map_err(|e| e.to_string())?;
        v.set_size(size).map_err(|e| e.to_string())?;
        return v.show().map_err(|e| e.to_string());
    }
    let window = app.get_window("main").ok_or("no main window")?;
    let start: Url = site_url(site).parse().map_err(|e| format!("{e}"))?;
    let events = app.clone();
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(start.clone()))
        .initialization_script(SCRIPT)
        .on_navigation(move |u| {
            if u.host_str() == Some(SAVE_HOST) {
                if let Some(link) = saved_link(u) { let _ = events.emit_to("main", "feed-save", link); }
                return false;
            }
            allowed(u)
        });
    let v = window.add_child(builder, pos, size).map_err(|e| e.to_string())?;
    // A child webview on Windows stays on about:blank unless told to go there once it exists.
    v.navigate(start).map_err(|e| e.to_string())
}

/// Hides the feed (another tab, a sheet on top, or time is up). Hiding pauses its video.
#[tauri::command]
pub async fn feed_hide(app: AppHandle) -> Result<(), String> {
    if let Some(v) = app.get_webview(LABEL) {
        let _ = v.eval("document.querySelectorAll('video').forEach(v => v.pause())");
        v.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Quipu's "Save for…" button: asks the page for the video on screen (page.js answers through the save address).
#[tauri::command]
pub async fn feed_save(app: AppHandle) -> Result<(), String> {
    let v = app.get_webview(LABEL).ok_or("feed not open")?;
    v.eval("window.__quipuSave && window.__quipuSave()").map_err(|e| e.to_string())
}

/// Opens TikTok (0) or Instagram (1) in the feed.
#[tauri::command]
pub async fn feed_site(app: AppHandle, site: u8) -> Result<(), String> {
    let v = app.get_webview(LABEL).ok_or("feed not open")?;
    v.navigate(site_url(site).parse().map_err(|e| format!("{e}"))?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_address_carries_only_app_links() {
        let ok: Url = "https://save.quipu.invalid/?url=https%3A%2F%2Fwww.tiktok.com%2F%40%2Fvideo%2F1".parse().unwrap();
        assert_eq!(saved_link(&ok).as_deref(), Some("https://www.tiktok.com/@/video/1"));
        let bad: Url = "https://save.quipu.invalid/?url=https%3A%2F%2Fevil.example%2F".parse().unwrap();
        assert!(saved_link(&bad).is_none());
    }
}
