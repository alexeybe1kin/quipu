//! Live events over a WebSocket. Browsers cannot set headers on a WebSocket, so the device token
//! comes in the first frame: `{"type":"auth","token":"..."}`. After that, one ServerEvent per frame.

use crate::App;
use axum::extract::State;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::response::Response;
use serde::Deserialize;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast::error::RecvError;

/// How long a new connection has to send its auth frame.
const AUTH_WAIT: Duration = Duration::from_secs(10);

#[derive(Deserialize)]
struct Auth { r#type: String, token: String }

pub async fn events(ws: WebSocketUpgrade, State(app): State<Arc<App>>) -> Response {
    ws.max_message_size(4096).on_upgrade(move |socket| serve(socket, app))
}

async fn authed(socket: &mut WebSocket, app: &App) -> bool {
    let Ok(Some(Ok(Message::Text(first)))) = tokio::time::timeout(AUTH_WAIT, socket.recv()).await else { return false };
    serde_json::from_str::<Auth>(&first).is_ok_and(|a| a.r#type == "auth" && app.token_ok(&a.token))
}

async fn serve(mut socket: WebSocket, app: Arc<App>) {
    if !authed(&mut socket, &app).await {
        let _ = socket.send(Message::Close(None)).await;
        return;
    }
    let mut rx = app.tx.subscribe();
    loop {
        tokio::select! {
            event = rx.recv() => match event {
                Ok(e) => {
                    let Ok(text) = serde_json::to_string(&e) else { continue };
                    if socket.send(Message::Text(text.into())).await.is_err() { return }
                }
                // Too slow to keep up: close; the app reconnects with backoff.
                Err(RecvError::Lagged(_)) | Err(RecvError::Closed) => { let _ = socket.send(Message::Close(None)).await; return }
            },
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return,
                _ => {}
            },
        }
    }
}
