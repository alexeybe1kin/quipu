//! Quipu's Rust core. The UI (React, in the system webview) calls these commands through
//! `invoke` (see src/core/cache.ts). Everything network-related lives in the frontend's backend
//! layer; the core keeps the on-device cache so the app opens instantly and searches offline.

mod cache;
#[cfg(target_os = "android")]
mod contacts;
#[cfg(not(target_os = "ios"))]
mod feed;
#[cfg(any(target_os = "android", test))]
mod gallery;

use cache::{Cache, Hit};
use serde_json::Value;
use tauri::{Manager, State};

fn err(e: rusqlite::Error) -> String {
    e.to_string()
}

#[tauri::command]
fn cache_save(cache: State<Cache>, chats: Vec<Value>) -> Result<(), String> {
    cache.save(&chats).map_err(err)
}

#[tauri::command]
fn cache_load(cache: State<Cache>) -> Result<Vec<Value>, String> {
    cache.load().map_err(err)
}

#[tauri::command]
fn cache_search(cache: State<Cache>, query: String, limit: Option<u32>) -> Result<Vec<Hit>, String> {
    cache.search(&query, limit.unwrap_or(30).min(200)).map_err(err)
}

/// Turns the Android connection service on or off (it reads push.json in the app data folder, see
/// gen/android/.../QuipuConnection.kt). The token stays in the app's private folder.
#[tauri::command]
fn push_service(app: tauri::AppHandle, on: bool, url: String, token: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let body = serde_json::json!({ "on": on, "url": url, "token": token }).to_string();
    let tmp = dir.join("push.json.tmp");
    std::fs::write(&tmp, body).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join("push.json")).map_err(|e| e.to_string())
}

/// Brings the main window back from the tray.
#[cfg(desktop)]
fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// On the desktop, closing the window hides Quipu in the tray, so messages keep arriving and notifying;
/// "Quit Quipu" in the tray menu really quits.
#[cfg(desktop)]
fn tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let open = MenuItem::with_id(app, "open", "Open Quipu", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Quipu", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Quipu")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|t, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_main(t.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(desktop)]
fn handlers() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    use feed::desktop::*;
    tauri::generate_handler![cache_save, cache_load, cache_search, push_service, feed_show, feed_hide, feed_site, feed_save]
}

#[cfg(target_os = "android")]
fn handlers() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    use feed::phone::*;
    use gallery::phone::*;
    tauri::generate_handler![
        cache_save, cache_load, cache_search, push_service, gallery_access, gallery_ask, gallery_shots, gallery_albums, gallery_read,
        feed_show, feed_hide, feed_site, feed_save, feed_back, contacts::phone_contacts
    ]
}

#[cfg(target_os = "ios")]
fn handlers() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![cache_save, cache_load, cache_search, push_service]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());
    // Fingerprint / face unlock for the app lock (src/state/lock.ts); the plugin exists only on phones.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_biometric::init());
    // The phone's photos, for the panel under the message box.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(gallery::phone::init());
    // TikTok and Instagram in a WebView of their own, for the Feed tab.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(feed::phone::init());
    // The phone's address book, read only after the owner asks for it.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(contacts::init());
    builder
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(Cache::open(&dir)?);
            #[cfg(desktop)]
            tray(app)?;
            Ok(())
        })
        .on_window_event(|_w, _e| {
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = _e {
                api.prevent_close();
                let _ = _w.hide();
            }
        })
        .invoke_handler(handlers())
        .run(tauri::generate_context!())
        .expect("error while running Quipu");
}
