//! Voice messages recorded in the app. `POST /v1/chats/{id}/voice?wave=…&pf=…&replyTo=…` with the recording as the
//! body. Phones and browsers record webm or mp4; the apps' own voice messages are Ogg Opus, so ffmpeg makes that
//! first. Instagram takes AAC in mp4 instead: its bridge passes the file on as it is. The bridges deliver an m.audio
//! with the voice mark as a real voice message, with its length and waveform.

use crate::App;
use crate::api::{Res, bad, internal, upstream};
use crate::ffmpeg;
use crate::model::Message;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

const MAX_AUDIO: usize = 24 * 1024 * 1024;
const OGG: (&str, &str) = ("audio/ogg; codecs=opus", "voice.ogg");
const M4A: (&str, &str) = ("audio/mp4", "voice.m4a");
const SLOW: &str = "Preparing the voice message took too long. Try a shorter one";
const FAILED: &str = "Couldn't read that recording";
const RATE: u64 = 48_000; // Opus always counts time at 48 kHz
const MAX_BARS: usize = 100;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ask {
    #[serde(default)] wave: String,
    pf: Option<String>,
    reply_to: Option<String>,
}

fn args(rest: &[&str]) -> Vec<String> {
    ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vn", "-map_metadata", "-1", "-ac", "1", "-ar", "48000"]
        .iter().chain(rest).map(|a| a.to_string()).collect()
}

async fn to_ogg(sound: &[u8]) -> Res<Vec<u8>> {
    ffmpeg::run(sound, &args(&["-c:a", "libopus", "-b:a", "32k", "-application", "voip", "-f", "ogg", "pipe:1"]), SLOW, FAILED).await
}

async fn to_m4a(sound: &[u8]) -> Res<Vec<u8>> {
    ffmpeg::run_to_file(sound, &args(&["-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", "-f", "mp4"]), "m4a", SLOW, FAILED).await
}

/// How long an Ogg Opus file plays, in ms: the sample count on its last page.
fn length_ms(ogg: &[u8]) -> Option<u64> {
    let page = ogg.windows(4).rposition(|w| w == b"OggS")?;
    let samples = u64::from_le_bytes(ogg.get(page + 6..page + 14)?.try_into().ok()?);
    Some(samples * 1000 / RATE)
}

/// "0,35,100" as Matrix loudness (0..1024). Anything unreadable means no waveform.
fn wave(list: &str) -> Vec<u32> {
    list.split(',').take(MAX_BARS).map(|n| n.trim().parse::<u32>().map(|v| v.min(100) * 1024 / 100)).collect::<Result<_, _>>().unwrap_or_default()
}

fn content(url: &str, (mime, name): (&str, &str), size: usize, ms: u64, wave: &[u32]) -> Value {
    json!({ "msgtype": "m.audio", "body": name, "filename": name, "url": url,
        "info": { "mimetype": mime, "size": size, "duration": ms },
        "org.matrix.msc3245.voice": {}, "org.matrix.msc1767.audio": { "duration": ms, "waveform": wave } })
}

async fn send(State(app): State<Arc<App>>, Path(id): Path<String>, Query(q): Query<Ask>, body: Bytes) -> Res<Json<Message>> {
    if !app.store().has_room(&id).map_err(internal)? { return Err((StatusCode::NOT_FOUND, "No such chat".into())) }
    if body.is_empty() { return Err(bad("No sound was recorded")) }
    let ogg = to_ogg(&body).await?;
    let ms = length_ms(&ogg).filter(|ms| *ms > 0).ok_or_else(|| bad("No sound was recorded"))?;
    let room = app.store().room_on(&id, q.pf.as_deref()).map_err(internal)?;
    let insta = app.store().room_pf(&room).map_err(internal)?.as_deref() == Some("ig");
    let (kind, file) = if insta { (M4A, to_m4a(&body).await?) } else { (OGG, ogg) };
    let size = file.len();
    let url = app.mx.upload(file, kind.0, kind.1).await.map_err(upstream)?;
    let content = crate::matrix::answering(content(&url, kind, size, ms, &wave(&q.wave)), q.reply_to.as_deref());
    let event = app.mx.send(&room, "m.room.message", &content).await.map_err(upstream)?;
    let mut m = app.record_sent(&room, &event, &content)?;
    if room != id || q.pf.is_some() { m.pf = app.store().chat_id_of(&room).map_err(internal)?.1.or(m.pf) }
    Ok(Json(m))
}

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/v1/chats/{id}/voice", post(send)).layer(DefaultBodyLimit::max(MAX_AUDIO))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waveform_is_scaled_and_checked() {
        assert_eq!(wave("0,50,100,900"), vec![0, 512, 1024, 1024]);
        assert!(wave("").is_empty() && wave("1,x").is_empty());
        assert_eq!(wave(&vec!["5"; 300].join(",")).len(), MAX_BARS);
    }

    #[test]
    fn goes_out_as_a_voice_message() {
        let c = content("mxc://a/b", OGG, 10, 2500, &[512]);
        assert_eq!(crate::msgview::media_kind(&c), Some("voice"));
        assert_eq!(crate::msgview::caption(&c), "");
        assert_eq!((&c["info"]["duration"], &c["org.matrix.msc1767.audio"]["waveform"][0]), (&json!(2500), &json!(512)));
    }

    /// Converts what a phone records (webm) when ffmpeg is installed (skipped otherwise).
    #[tokio::test]
    async fn makes_what_each_app_takes() {
        if std::process::Command::new(ffmpeg::program()).arg("-version").output().is_err() { return }
        let webm = std::process::Command::new(ffmpeg::program()).args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
            "sine=frequency=300:duration=2", "-c:a", "libopus", "-f", "webm", "pipe:1"]).output().unwrap().stdout;
        let ogg = to_ogg(&webm).await.unwrap();
        assert!(&ogg[..4] == b"OggS" && ogg.windows(8).any(|w| w == b"OpusHead"));
        let ms = length_ms(&ogg).unwrap();
        assert!((1950..2150).contains(&ms), "{ms}");
        assert_eq!(&to_m4a(&webm).await.unwrap()[4..8], b"ftyp");
        assert!(to_ogg(b"not sound").await.is_err() && to_m4a(b"not sound").await.is_err());
    }
}
