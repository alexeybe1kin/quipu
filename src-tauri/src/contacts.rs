//! The phone's address book. Kotlin (gen/android/.../ContactsPlugin.kt) asks the owner and reads it; this only passes
//! the answer to the page, which sends it to the owner's server.

use serde_json::{Value, json};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, State, Wry};

pub struct Contacts(PluginHandle<Wry>);

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("contacts")
        .setup(|app, api| {
            app.manage(Contacts(api.register_android_plugin("dev.quipu.app", "ContactsPlugin")?));
            Ok(())
        })
        .build()
}

/// `{ allowed, contacts: [{ name, phone }] }`. With `ask`, Android may show its question first.
#[tauri::command]
pub async fn phone_contacts(contacts: State<'_, Contacts>, ask: bool) -> Result<Value, String> {
    contacts.0.run_mobile_plugin_async("read", json!({ "ask": ask })).await.map_err(|e| e.to_string())
}
