//! Quipu's Rust core. The UI (React, in the system webview) calls these commands through
//! `invoke` (see src/core/cache.ts). Everything network-related lives in the frontend's backend
//! layer; the core keeps the on-device cache so the app opens instantly and searches offline.

mod cache;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(Cache::open(&dir)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![cache_save, cache_load, cache_search])
        .run(tauri::generate_context!())
        .expect("error while running Quipu");
}
