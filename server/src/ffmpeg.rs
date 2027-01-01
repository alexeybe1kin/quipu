//! Runs ffmpeg on bytes in memory: GIFs to stickers (gifs.rs), recordings to voice messages (voice.rs).

use crate::api::{Res, bad, internal};
use axum::http::StatusCode;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const LIMIT: Duration = Duration::from_secs(60);

pub fn program() -> String { std::env::var("QUIPU_FFMPEG").ok().filter(|f| !f.is_empty()).unwrap_or_else(|| "ffmpeg".into()) }

/// Feeds `input` to ffmpeg (`args` read pipe:0 and write pipe:1) and answers with its output. `slow` and `failed`
/// are what the owner is told when it takes too long or can't read the input.
pub async fn run(input: &[u8], args: &[String], slow: &str, failed: &str) -> Res<Vec<u8>> {
    let out = feed(input, args, slow, failed).await?;
    if out.is_empty() { return Err(bad(failed)) }
    Ok(out)
}

/// The same for formats that ffmpeg can't write to a pipe (mp4): the output goes through a file that is removed again.
pub async fn run_to_file(input: &[u8], args: &[String], ext: &str, slow: &str, failed: &str) -> Res<Vec<u8>> {
    static N: AtomicU64 = AtomicU64::new(0);
    let path = std::env::temp_dir().join(format!("quipu-{}-{}.{ext}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    let args: Vec<String> = args.iter().cloned().chain(["-y".into(), path.to_string_lossy().into_owned()]).collect();
    let done = feed(input, &args, slow, failed).await;
    let out = tokio::fs::read(&path).await;
    let _ = tokio::fs::remove_file(&path).await;
    done?;
    out.ok().filter(|o| !o.is_empty()).ok_or_else(|| bad(failed))
}

async fn feed(input: &[u8], args: &[String], slow: &str, failed: &str) -> Res<Vec<u8>> {
    let mut child = tokio::process::Command::new(program()).args(args).kill_on_drop(true)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()
        .map_err(|e| { tracing::error!("ffmpeg: {e}"); internal("ffmpeg is missing on the server (QUIPU_FFMPEG)") })?;
    let (mut stdin, mut stdout, mut stderr) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let data = input.to_vec();
    // Feed and read at once: ffmpeg blocks when either pipe is full.
    let writer = tokio::spawn(async move { if let Some(w) = stdin.as_mut() { let _ = w.write_all(&data).await; } drop(stdin) });
    let work = async {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        if let Some(o) = stdout.as_mut() { o.read_to_end(&mut out).await.map_err(internal)?; }
        if let Some(e) = stderr.as_mut() { let _ = e.read_to_end(&mut err).await; }
        let status = child.wait().await.map_err(internal)?;
        Ok::<_, (StatusCode, String)>((status, out, err))
    };
    let (status, out, err) = tokio::time::timeout(LIMIT, work).await.map_err(|_| bad(slow))??;
    let _ = writer.await;
    if !status.success() {
        tracing::warn!("ffmpeg failed: {}", String::from_utf8_lossy(&err));
        return Err(bad(failed));
    }
    Ok(out)
}
