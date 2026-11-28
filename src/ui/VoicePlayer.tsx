/* Voice note and audio player: play/pause, a waveform measured from the audio that fills as it plays,
   elapsed / total, and a speed switch (1x, 1.5x, 2x, 0.5x) that is remembered. One plays at a time. */
import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import type { Media } from "../core/types";
import { measureWave } from "./audioWave";
import { clock } from "./format";
import { Icon } from "./Icons";

const BARS = 36;
const FLAT = 0.25;
const SPEEDS = [1, 1.5, 2, 0.5];
const RATE_KEY = "quipu.voiceRate";

/** The <audio> that is playing now, so starting another one pauses it. */
let playing: HTMLAudioElement | null = null;
let rate = readRate();

function readRate(): number {
  try { const r = Number(localStorage.getItem(RATE_KEY)); return SPEEDS.includes(r) ? r : 1; } catch { return 1; }
}

/** Resample a loudness list to a fixed number of bars (a flat line when there is none). */
function bars(wave?: number[]): number[] {
  if (!wave?.length) return Array.from({ length: BARS }, () => FLAT);
  return Array.from({ length: BARS }, (_, i) => {
    const v = wave[Math.min(wave.length - 1, Math.floor((i / BARS) * wave.length))];
    return Math.min(1, Math.max(0.08, v));
  });
}

/** The waveform from the audio once the note is on screen; until then (or if it can't be read) the bridge's. */
function useWave(src: string, given?: number[]) {
  const box = useRef<HTMLDivElement>(null);
  const [wave, setWave] = useState<number[] | undefined>(undefined);
  useEffect(() => {
    const el = box.current;
    if (!el || !src) return;
    let live = true;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      void measureWave(src, BARS).then(w => { if (live && w) setWave(w); });
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => { live = false; io.disconnect(); };
  }, [src]);
  return { box, levels: bars(wave ?? given) };
}

export function VoicePlayer({ m, me }: { m: Media; me?: boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [pos, setPos] = useState(0);        // ms
  const [len, setLen] = useState(m.dur ?? 0);
  const [speed, setSpeed] = useState(rate);
  const [failed, setFailed] = useState(false);
  const { box, levels } = useWave(m.src, m.wave);
  const done = len ? pos / len : 0;

  useEffect(() => () => { if (playing === audio.current) playing = null; }, []);

  function toggle() {
    const a = audio.current;
    if (!a || failed) return;
    if (!a.paused) { a.pause(); return; }
    if (playing && playing !== a) playing.pause();
    playing = a;
    a.playbackRate = rate; // the speed last chosen on any note
    setSpeed(rate);
    /* NotAllowedError = the browser wants a real tap first; anything else means the file cannot play. */
    a.play().catch((e: unknown) => { if (!(e instanceof DOMException && e.name === "NotAllowedError")) setFailed(true); });
  }

  function nextSpeed() {
    rate = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    try { localStorage.setItem(RATE_KEY, String(rate)); } catch { /* private mode: this session only */ }
    setSpeed(rate);
    if (audio.current) audio.current.playbackRate = rate;
  }

  /** Tap on the waveform to jump there. */
  function seek(e: PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    const a = audio.current;
    if (!a || !len) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = (Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * len) / 1000;
    setPos(a.currentTime * 1000);
  }

  const label = m.kind === "voice" ? "voice message" : m.name || "audio";
  return (
    <div className={`vp${me ? " me" : ""}`}>
      <button className="vp-btn" onClick={toggle} disabled={failed} aria-label={`${on ? "Pause" : "Play"} ${label}`}>
        <Icon n={on ? "pause" : "play"} c="s20" />
      </button>
      <div className="vp-body">
        {m.kind === "audio" && m.name ? <div className="vp-name" dir="auto">{m.name}</div> : null}
        <div ref={box} className="vp-wave" aria-hidden="true" onPointerDown={seek}>
          {levels.map((v, i) => <i key={i} className={i / BARS < done ? "on" : ""} style={{ height: `${Math.round(v * 100)}%` }} />)}
        </div>
        <div className="vp-time">{failed ? "Can't play this" : on || pos ? `${clock(pos)} / ${clock(len)}` : clock(len)}</div>
      </div>
      <button className="vp-rate press" onClick={e => { e.stopPropagation(); nextSpeed(); }} disabled={failed}
        aria-label={`Playback speed ${speed}x. Tap to change`}>{speed}×</button>
      <audio ref={audio} src={m.src || undefined} preload="metadata"
        onPlay={() => setOn(true)} onPause={() => setOn(false)}
        onEnded={() => { setOn(false); setPos(0); }}
        onTimeUpdate={e => setPos(e.currentTarget.currentTime * 1000)}
        onLoadedMetadata={e => { const d = e.currentTarget.duration; if (Number.isFinite(d) && d > 0) setLen(d * 1000); }}
        onError={() => { if (m.src) setFailed(true); }} />
    </div>
  );
}
