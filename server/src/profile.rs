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
use serde::Serialize;
use std::sync::Arc;

/// Photos are resized on the device first; this only stops runaway uploads.
const MAX_PHOTO: usize = 5 * 1024 * 1024;
/// Size of the photo the apps get (a square thumbnail).
const PHOTO_PX: u32 = 256;

#[derive(Serialize, Clone, Debug)]
pub struct Me {
    pub name: String,
    /// A signed `/v1/media/...` path, or absent when there is no photo.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub photo: Option<String>,
}

fn upstream(e: crate::matrix::MxError) -> (StatusCode, String) {
    tracing::warn!("profile: {e}");
    (StatusCode::BAD_GATEWAY, "Your Matrix server didn't take it. Try again".into())
}

async fn load(app: &App) -> Result<Me, crate::matrix::MxError> {
    let v = app.mx.profile().await?;
    let name = v["displayname"].as_str().filter(|n| !n.is_empty()).unwrap_or("You").to_string();
    let photo = v["avatar_url"].as_str().and_then(|m| app.signer.path(m, Some((PHOTO_PX, PHOTO_PX))));
    Ok(Me { name, photo })
}

/// Answers with the new profile and tells every open app.
async fn changed(app: &App) -> Res<Json<Me>> {
    let me = load(app).await.map_err(upstream)?;
    app.emit(Event::Me { me: me.clone() });
    Ok(Json(me))
}

/// GET /v1/me
async fn me(State(app): State<Arc<App>>) -> Res<Json<Me>> { load(&app).await.map(Json).map_err(upstream) }

/// PUT /v1/me/photo with the image bytes as the body (Content-Type image/jpeg, png or webp).
async fn set_photo(State(app): State<Arc<App>>, headers: HeaderMap, body: Bytes) -> Res<Json<Me>> {
    let kind = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default();
    if !matches!(kind, "image/jpeg" | "image/png" | "image/webp") { return Err(bad("The photo must be a JPEG, PNG or WebP image")) }
    if body.is_empty() || body.len() > MAX_PHOTO { return Err(bad("The photo must be under 5 MB")) }
    let mxc = app.mx.upload(body.to_vec(), kind, "photo").await.map_err(upstream)?;
    app.mx.set_avatar(&mxc).await.map_err(upstream)?;
    changed(&app).await
}

/// DELETE /v1/me/photo
async fn remove_photo(State(app): State<Arc<App>>) -> Res<Json<Me>> {
    app.mx.set_avatar("").await.map_err(upstream)?;
    changed(&app).await
}

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/v1/me", get(me))
        .route("/v1/me/photo", put(set_photo).delete(remove_photo))
        .layer(DefaultBodyLimit::max(MAX_PHOTO + 1024))
}
