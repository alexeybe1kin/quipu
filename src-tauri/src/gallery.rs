//! The phone's photos for the panel under the message box. Kotlin (gen/android/.../GalleryPlugin.kt)
//! lists the gallery and copies a picked file into the app's cache; `take` reads that copy and
//! deletes it, so the page gets the bytes and nothing is left behind.

use std::io::{Error, ErrorKind, Result};
use std::path::Path;

/// Reads the copy at `path` and deletes it. Only files inside `cache` are touched.
fn take(cache: &Path, path: &Path) -> Result<Vec<u8>> {
    let file = path.canonicalize()?;
    if !file.starts_with(cache.canonicalize()?) {
        return Err(Error::new(ErrorKind::PermissionDenied, "not a file from the gallery"));
    }
    let bytes = std::fs::read(&file);
    let _ = std::fs::remove_file(&file);
    bytes
}

#[cfg(target_os = "android")]
pub mod phone {
    use serde_json::{Value, json};
    use tauri::ipc::Response;
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{AppHandle, Manager, State, Wry};

    pub struct Gallery(PluginHandle<Wry>);
    type Answer = Result<Value, String>;

    pub fn init() -> TauriPlugin<Wry> {
        Builder::new("gallery")
            .setup(|app, api| {
                app.manage(Gallery(api.register_android_plugin("dev.quipu.app", "GalleryPlugin")?));
                Ok(())
            })
            .build()
    }

    impl Gallery {
        async fn call(&self, command: &str, args: Value) -> Answer {
            self.0.run_mobile_plugin_async(command, args).await.map_err(|e| e.to_string())
        }
    }

    #[tauri::command]
    pub async fn gallery_access(gallery: State<'_, Gallery>) -> Answer {
        gallery.call("access", json!({})).await
    }

    #[tauri::command]
    pub async fn gallery_ask(gallery: State<'_, Gallery>) -> Answer {
        gallery.call("ask", json!({})).await
    }

    #[tauri::command]
    pub async fn gallery_shots(gallery: State<'_, Gallery>, album: Option<String>, offset: u32, limit: u32) -> Answer {
        gallery.call("shots", json!({ "album": album, "offset": offset, "limit": limit.min(60) })).await
    }

    #[tauri::command]
    pub async fn gallery_albums(gallery: State<'_, Gallery>) -> Answer {
        gallery.call("albums", json!({})).await
    }

    /// The whole file, as raw bytes.
    #[tauri::command]
    pub async fn gallery_read(app: AppHandle, gallery: State<'_, Gallery>, id: String) -> Result<Response, String> {
        let id: i64 = id.parse().map_err(|_| "Unknown photo".to_string())?;
        let copy = gallery.call("copy", json!({ "id": id })).await?;
        let path = copy["path"].as_str().ok_or("Couldn't read the photo")?.to_string();
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        let read = tauri::async_runtime::spawn_blocking(move || super::take(&cache, path.as_ref())).await;
        read.map_err(|e| e.to_string())?.map(Response::new).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::take;

    #[test]
    fn reads_the_copy_once_and_nothing_outside_the_cache() {
        let root = std::env::temp_dir().join(format!("quipu-gallery-{}", std::process::id()));
        let cache = root.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        let (copy, other) = (cache.join("a"), root.join("private"));
        std::fs::write(&copy, b"photo").unwrap();
        std::fs::write(&other, b"secret").unwrap();

        assert_eq!(take(&cache, &copy).unwrap(), b"photo");
        assert!(!copy.exists());
        assert!(take(&cache, &cache.join("../private")).is_err());
        assert!(other.exists());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
