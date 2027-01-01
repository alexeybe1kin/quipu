//! Cuts a recording into short pieces for the speech engine, so its words can be shown while the rest is still
//! being heard and every piece gets its own language. The engine listens in windows of 30 seconds anyway, so
//! pieces just under that cost no extra time. Cuts fall in the quietest moment, between words.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use tokio::io::AsyncReadExt;
use tokio::process::{Child, ChildStdout, Command};

const RATE: usize = 16_000; // samples a second, one channel: what the speech models listen to
/// A recording up to this long stays whole.
const WHOLE: usize = 30 * RATE;
/// A cut falls between these two points, and at least `REST` before the end so no crumb is left over.
const CUT_FROM: usize = 15 * RATE;
const CUT_TO: usize = 28 * RATE;
const REST: usize = 4 * RATE;
/// Loudness is compared over a quarter of a second.
const HUSH: usize = RATE / 4;
/// A piece never louder than this holds no speech; engines make words up when they are given silence.
const SILENT: u16 = 120;

pub struct Pieces { child: Child, out: ChildStdout, file: PathBuf, buf: Vec<i16>, ended: bool,
    /// ffmpeg could read the recording (even when all of it was silent).
    pub read: bool }

impl Drop for Pieces {
    fn drop(&mut self) { let _ = std::fs::remove_file(&self.file); }
}

impl Pieces {
    /// None when ffmpeg is not installed or did not start: the caller then sends the recording as it is.
    pub async fn open(audio: &[u8]) -> Option<Self> {
        static N: AtomicU32 = AtomicU32::new(0);
        // A file and not a pipe: m4a recordings often keep their index at the end.
        let file = std::env::temp_dir().join(format!("quipu-audio-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        if let Err(e) = tokio::fs::write(&file, audio).await { tracing::warn!("speech pieces: {e}"); let _ = std::fs::remove_file(&file); return None }
        let started = Command::new(crate::ffmpeg::program()).args(["-hide_banner", "-loglevel", "error", "-nostdin", "-i"]).arg(&file)
            .args(["-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"])
            .kill_on_drop(true).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn();
        match started {
            Ok(mut child) => { let out = child.stdout.take()?; Some(Self { child, out, file, buf: Vec::new(), ended: false, read: false }) }
            Err(e) => { tracing::warn!("speech pieces: ffmpeg: {e}"); let _ = std::fs::remove_file(&file); None }
        }
    }

    /// The next piece as a WAV file, or None at the end. Silent pieces are left out.
    pub async fn next(&mut self) -> Option<Vec<u8>> {
        loop {
            self.fill().await;
            if self.buf.is_empty() { let _ = self.child.wait().await; return None }
            let at = if self.ended && self.buf.len() <= WHOLE { self.buf.len() } else { cut(&self.buf) };
            let piece: Vec<i16> = self.buf.drain(..at).collect();
            if !silent(&piece) { return Some(wav(&piece)) }
        }
    }

    /// Reads on until there is enough to choose a cut from, so a long recording is never in memory whole.
    async fn fill(&mut self) {
        let mut raw = Vec::with_capacity(RATE * 2);
        while !self.ended && self.buf.len() <= WHOLE + REST {
            raw.clear();
            let read = (&mut self.out).take(RATE as u64 * 2).read_to_end(&mut raw).await;
            if read.is_err() || raw.len() < RATE * 2 { self.ended = true }
            self.read |= raw.len() > 1;
            self.buf.extend(raw.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])));
        }
    }
}

/// Where to cut: the middle of the quietest quarter second, the latest one when several are as quiet.
fn cut(s: &[i16]) -> usize {
    let to = CUT_TO.min(s.len().saturating_sub(REST));
    let loud = |at: usize| s[at..at + HUSH].iter().map(|v| u64::from(v.unsigned_abs())).sum::<u64>();
    (CUT_FROM..to.saturating_sub(HUSH)).step_by(HUSH / 5).rev().min_by_key(|&at| loud(at)).map_or(to, |at| at + HUSH / 2)
}

fn silent(s: &[i16]) -> bool { s.iter().all(|v| v.unsigned_abs() < SILENT) }

fn wav(s: &[i16]) -> Vec<u8> {
    let (rate, bytes) = (RATE as u32, s.len() as u32 * 2);
    let mut w = Vec::with_capacity(44 + s.len() * 2);
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + bytes).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&[1, 0, 1, 0]); // plain samples, one channel
    w.extend_from_slice(&rate.to_le_bytes());
    w.extend_from_slice(&(rate * 2).to_le_bytes());
    w.extend_from_slice(&[2, 0, 16, 0]); // two bytes each
    w.extend_from_slice(b"data");
    w.extend_from_slice(&bytes.to_le_bytes());
    for v in s { w.extend_from_slice(&v.to_le_bytes()) }
    w
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(secs: usize) -> Vec<i16> { (0..secs * RATE).map(|i| if i % 40 < 20 { 6000 } else { -6000 }).collect() }

    #[test]
    fn cuts_in_the_pause() {
        let mut s = tone(34);
        s[20 * RATE..20 * RATE + RATE / 2].fill(3);
        let at = cut(&s);
        assert!((20 * RATE..=20 * RATE + RATE / 2).contains(&at), "cut at {at}");
    }

    #[test]
    fn without_a_pause_the_piece_is_as_long_as_it_may_be() {
        let at = cut(&tone(34));
        assert!(at > 27 * RATE && at <= CUT_TO);
        let short = tone(30);
        assert!(short.len() - cut(&short) >= REST, "no crumb is left for the end");
    }

    #[test]
    fn writes_a_wav_header() {
        let w = wav(&[1, -1]);
        assert_eq!((w.len(), &w[..4], &w[40..44]), (48, b"RIFF".as_slice(), 4u32.to_le_bytes().as_slice()));
        assert!(silent(&[5; 100]) && !silent(&[5, -4000]));
    }

    /// The whole recording comes back in order, in pieces the engine takes in one go (skipped without ffmpeg).
    #[tokio::test]
    async fn nothing_is_lost_between_pieces() {
        if std::process::Command::new(crate::ffmpeg::program()).arg("-version").output().is_err() { return }
        let mut s = tone(70);
        s[40 * RATE..41 * RATE].fill(0);
        let mut p = Pieces::open(&wav(&s)).await.unwrap();
        let file = p.file.clone();
        let mut back = Vec::new();
        let mut count = 0;
        while let Some(w) = p.next().await {
            assert!(w.len() <= 44 + WHOLE * 2);
            back.extend(w[44..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])));
            count += 1;
        }
        assert_eq!(back, s);
        assert!(count >= 3);
        drop(p);
        assert!(!file.exists());
        let mut junk = Pieces::open(b"not a recording").await.unwrap();
        assert!(junk.next().await.is_none() && !junk.read);
        let mut hush = Pieces::open(&wav(&[0; RATE])).await.unwrap();
        assert!(hush.next().await.is_none() && hush.read);
    }
}
