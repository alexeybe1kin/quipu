//! The owner's own profile: name and photo. Kept in the Matrix profile (one source of truth), so every
//! Quipu device sees the same photo. Bridges do not copy it to WhatsApp or Instagram: there the photo
//! stays as set on the phone.

use crate::App;
use crate::api::{Res, bad};
use crate::model::Event;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::routing::{get, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// Photos are resized on the device first; this only stops runaway uploads.
pub(crate) const MAX_PHOTO: usize = 5 * 1024 * 1024;
/// Size of the photo the apps get (a square thumbnail).
const PHOTO_PX: u32 = 256;
/// WhatsApp's own limits: a name of 25 characters, an About of 139.
const MAX_NAME: usize = 25;
const MAX_ABOUT: usize = 139;
/// The About text lives in Quipu (Matrix profiles have no field for it).
const ABOUT_KEY: &str = "me_about";

#[derive(Serialize, Clone, Debug)]
pub struct Me {
    pub name: String,
    /// A signed `/v1/media/...` path, or absent when there is no photo.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub photo: Option<String>,
    /// A short line about you ("Available", "At the gym"), or absent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
}

fn upstream(e: crate::matrix::MxError) -> (StatusCode, String) {
    tracing::warn!("profile: {e}");
    (StatusCode::BAD_GATEWAY, "Your Matrix server didn't take it. Try again".into())
}

async fn load(app: &App) -> Result<Me, crate::matrix::MxError> {
    let v = app.mx.profile().await?;
    let name = v["displayname"].as_str().filter(|n| !n.is_empty()).unwrap_or("You").to_string();
    let _ = app.store().set(crate::ai_names::PROFILE, &name); // so the AI knows who "Me" is
    let photo = v["avatar_url"].as_str().and_then(|m| app.signer.path(m, Some((PHOTO_PX, PHOTO_PX))));
    let about = app.store().get(ABOUT_KEY).ok().flatten().filter(|a| !a.is_empty());
    Ok(Me { name, photo, about })
}

/// Answers with the new profile and tells every open app.
async fn changed(app: &App) -> Res<Json<Me>> {
    let me = load(app).await.map_err(upstream)?;
    app.emit(Event::Me { me: me.clone() });
    Ok(Json(me))
}

/// GET /v1/me
async fn me(State(app): State<Arc<App>>) -> Res<Json<Me>> { load(&app).await.map(Json).map_err(upstream) }

/// The type of an uploaded photo; an error the owner can read when it is not a photo or too big.
pub(crate) fn check_photo<'a>(headers: &'a HeaderMap, body: &Bytes) -> Res<&'a str> {
    let kind = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default();
    if !matches!(kind, "image/jpeg" | "image/png" | "image/webp") { return Err(bad("The photo must be a JPEG, PNG or WebP image")) }
    if body.is_empty() || body.len() > MAX_PHOTO { return Err(bad("The photo must be under 5 MB")) }
    Ok(kind)
}

/// PUT /v1/me/photo with the image bytes as the body (Content-Type image/jpeg, png or webp).
async fn set_photo(State(app): State<Arc<App>>, headers: HeaderMap, body: Bytes) -> Res<Json<Me>> {
    let kind = check_photo(&headers, &body)?;
    let mxc = app.mx.upload(body.to_vec(), kind, "photo").await.map_err(upstream)?;
    app.mx.set_avatar(&mxc).await.map_err(upstream)?;
    changed(&app).await
}

#[derive(Deserialize)]
struct MePatch { name: Option<String>, about: Option<String> }

/// PATCH /v1/me with `{ name?, about? }`. A name is 1 to 25 characters; an empty About clears it.
async fn edit(State(app): State<Arc<App>>, Json(b): Json<MePatch>) -> Res<Json<Me>> {
    if let Some(a) = &b.about {
        if a.trim().chars().count() > MAX_ABOUT { return Err(bad("About is up to 139 characters")) }
    }
    if let Some(n) = &b.name {
        let n = n.trim();
        if n.is_empty() || n.chars().count() > MAX_NAME { return Err(bad("A name is 1 to 25 characters")) }
        app.mx.set_displayname(n).await.map_err(upstream)?;
    }
    if let Some(a) = &b.about { app.store().set(ABOUT_KEY, a.trim()).map_err(crate::api::internal)?; }
    changed(&app).await
}

/// Your profile on one linked app, for the app's "Copy from" rows.
#[derive(Serialize)]
struct AppMe { pf: &'static str, name: String, #[serde(skip_serializing_if = "Option::is_none")] photo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] handle: Option<String> }

/// GET /v1/me/apps: how you appear on each linked app (read only: the bridges cannot change it).
async fn apps(State(app): State<Arc<App>>) -> Json<Vec<AppMe>> {
    let list = app.bridges.own_profiles().await.into_iter().map(|p| AppMe {
        photo: p.avatar.as_deref().and_then(|m| app.signer.path(m, Some((PHOTO_PX, PHOTO_PX)))),
        pf: p.pf, name: p.name, handle: p.handle,
    }).collect();
    Json(list)
}

#[derive(Deserialize)]
struct CopyFrom { pf: String }

/// POST /v1/me/copy with `{ pf }`: takes your name and photo from that app into Quipu.
async fn copy(State(app): State<Arc<App>>, Json(b): Json<CopyFrom>) -> Res<Json<Me>> {
    let p = app.bridges.own_profiles().await.into_iter().find(|p| p.pf == b.pf).ok_or_else(|| bad("Connect this app first"))?;
    let name: String = p.name.trim().chars().take(MAX_NAME).collect();
    if !name.is_empty() { app.mx.set_displayname(&name).await.map_err(upstream)?; }
    if let Some(mxc) = &p.avatar { app.mx.set_avatar(mxc).await.map_err(upstream)?; }
    changed(&app).await
}

/// DELETE /v1/me/photo
async fn remove_photo(State(app): State<Arc<App>>) -> Res<Json<Me>> {
    app.mx.set_avatar("").await.map_err(upstream)?;
    changed(&app).await
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/me", get(me).patch(edit))
        .route("/v1/me/photo", put(set_photo).delete(remove_photo))
        .route("/v1/me/apps", get(apps))
        .route("/v1/me/copy", axum::routing::post(copy))
        .layer(DefaultBodyLimit::max(MAX_PHOTO + 1024))
}
