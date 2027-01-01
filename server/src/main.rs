//! social-core: the Quipu server. It sits between the Quipu apps and a Matrix homeserver (with its
//! mautrix bridges), keeps its own store and turns Matrix into the small API in docs/server-api.md.

mod api;
mod audio_pieces;
mod archive;
mod block;
mod bridges;
mod calls;
mod identity;
mod lists;
mod lookup;
mod maigret;
mod profile;
mod groups;
mod gifs;
mod forward;
mod ffmpeg;
mod files;
mod scam;
mod scam_signs;
mod scam_ai;
mod guard;
mod guard_check;
mod em_watch;
mod emergency;
mod about;
mod address_book;
mod ai;
mod ai_context;
mod ai_find;
mod ai_health;
mod ai_match;
mod ai_model;
mod ai_names;
mod ai_text;
mod keys;
mod listen;
mod matches;
mod mcp;
mod mcp_call;
mod mcp_read;
mod mcp_tools;
mod streak;
mod clips;
mod cond;
mod config;
mod contacts;
mod dates;
mod matrix;
mod media;
mod merge;
mod model;
mod msgview;
mod people;
mod photos;
mod poll;
mod push;
mod recap;
mod receipts;
mod saved;
mod speech;
mod stickers;
mod sticker_tags;
mod start_chat;
mod store;
mod store_msgs;
mod sync;
mod tags;
mod transcript;
mod translate;
mod typing;
mod chat_tags;
mod voice;
mod when;
mod ws;

use model::Event;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::broadcast;

/// How often due scheduled messages are looked for.
const SCHEDULE_TICK: Duration = Duration::from_secs(10);

pub struct App {
    store: Mutex<store::Store>,
    pub mx: matrix::Matrix,
    pub tx: broadcast::Sender<Event>,
    pub bridges: bridges::Bridges,
    pub signer: media::Signer,
    pub clips: clips::Clips,
    pub refresh: sync::Refresher,
    pub push: push::Pusher,
    pub typing: typing::Shows,
    tokens: Vec<String>,
    password: String,
}

impl App {
    pub fn store(&self) -> MutexGuard<'_, store::Store> {
        self.store.lock().unwrap_or_else(|p| p.into_inner())
    }
    /// Tells every open app; room ids become the merged chat's id first (no caller holds the store lock).
    pub fn emit(&self, e: Event) { let e = merge::remap(&self.store(), e); let _ = self.tx.send(e); } // no listeners is fine

    /// Uses the saved Matrix session when it still works, else logs in with the password.
    pub async fn login(&self) -> Result<(), String> {
        let saved = self.store().get("mx_token").map_err(|e| e.to_string())?;
        if let Some(t) = saved {
            self.mx.set_token(&t);
            if self.mx.whoami().await.is_ok_and(|u| u == self.mx.user) { return Ok(()) }
        }
        let token = self.mx.login(&self.password).await.map_err(|e| e.to_string())?;
        self.store().set("mx_token", &token).map_err(|e| e.to_string())
    }
}

/// Sends scheduled messages when they fall due. A failed send stays queued and is tried next tick.
async fn scheduler(app: Arc<App>) {
    loop {
        tokio::time::sleep(SCHEDULE_TICK).await;
        typing::tick(&app);
        let due = match app.store().due(when::now_ms()) { Ok(d) => d, Err(e) => { tracing::error!("{e}"); continue } };
        for (id, room, text) in due {
            let content = matrix::text_content(&text, None);
            match app.mx.send(&room, "m.room.message", &content).await {
                Ok(event) => {
                    let _ = app.store().remove_message(&id);
                    typing::forget(&app, &id).await;
                    if let Err(e) = app.record_sent(&room, &event, &content) { tracing::error!("{e:?}") }
                    let chat = app.store().chat(&room, &app.signer).ok().flatten();
                    if let Some(chat) = chat { app.emit(Event::Chat { chat }) } // drops the "scheduled" bubble
                }
                Err(e) => tracing::warn!("scheduled send to {room}: {e}"),
            }
        }
    }
}

/// Ctrl-C, or SIGTERM from Docker or systemd on Linux: stop taking requests and let open ones finish.
async fn stop_signal() {
    #[cfg(unix)]
    {
        let mut term = match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(s) => s,
            Err(e) => { tracing::warn!("SIGTERM handler: {e}"); let _ = tokio::signal::ctrl_c().await; return }
        };
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
    }
    #[cfg(not(unix))]
    { let _ = tokio::signal::ctrl_c().await; }
    tracing::info!("stopping");
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "quipu_server=info".into()))
        .init();
    let mut cfg = match config::Config::from_env() { Ok(c) => c, Err(e) => { eprintln!("{e}"); std::process::exit(2) } };
    let store = match store::Store::open(&cfg.db) { Ok(s) => s, Err(e) => { eprintln!("opening {}: {e}", cfg.db); std::process::exit(2) } };
    let (tx, _) = broadcast::channel(256);
    let app = Arc::new(App {
        store: Mutex::new(store),
        mx: matrix::Matrix::new(&cfg.matrix_url, &cfg.matrix_user),
        tx,
        bridges: bridges::Bridges::new(std::mem::take(&mut cfg.bridges), &cfg.matrix_user),
        signer: media::Signer::new(&cfg.tokens),
        clips: clips::Clips::new(cfg.clips_dir.clone().into(), cfg.ytdlp.clone(), cfg.ytdlp_cookies.clone()),
        refresh: Default::default(),
        push: Default::default(),
        typing: Default::default(),
        tokens: cfg.tokens.clone(),
        password: cfg.matrix_password.clone(),
    });
    if let Err(e) = app.login().await { eprintln!("Matrix login as {}: {e}", cfg.matrix_user); std::process::exit(1) }
    tracing::info!("signed in to Matrix as {}", cfg.matrix_user);

    tokio::spawn(sync::run(app.clone()));
    tokio::spawn(scheduler(app.clone()));
    tokio::spawn(push::run(app.clone()));
    tokio::spawn(archive::load_all(app.clone()));
    tokio::spawn(scam::run(app.clone()));
    tokio::spawn(em_watch::run(app.clone()));
    tokio::spawn(matches::run(app.clone()));
    tokio::spawn(streak::run(app.clone()));
    tokio::spawn(dates::run(app.clone()));
    tokio::spawn(listen::run(app.clone()));
    tokio::spawn(about::run(app.clone()));
    tokio::spawn(address_book::run(app.clone()));

    let listener = match tokio::net::TcpListener::bind(cfg.listen).await { Ok(l) => l, Err(e) => { eprintln!("listen {}: {e}", cfg.listen); std::process::exit(1) } };
    tracing::info!("social-core listening on {}", cfg.listen);
    let shutdown = stop_signal();
    if let Err(e) = axum::serve(listener, api::router(app, &cfg)).with_graceful_shutdown(shutdown).await {
        eprintln!("server: {e}");
    }
}
