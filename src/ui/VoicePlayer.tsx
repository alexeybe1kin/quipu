/* Voice note and audio player: play/pause, a waveform measured from the audio that fills as it plays,
   elapsed / total, and a speed switch (1x, 1.5x, 2x, 0.5x) that is remembered. One plays at a time. */
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { Heard, Media } from "../core/types";
import { measureWave } from "./audioWave";
import { clock } from "./format";
import { Icon } from "./Icons";
import { VoiceTextArrow } from "./VoiceText";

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

export function VoicePlayer({ m, me, msg }: { m: Media; me?: boolean; msg?: { chatId: string; msgId: string; words?: Heard } }) {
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

  /** Jumps to `ms` (kept inside the note). Playing notes keep playing from there; paused ones start there. */
  function jump(ms: number) {
    const a = audio.current;
    if (!a || !len) return;
    const t = Math.min(len, Math.max(0, ms));
    a.currentTime = t / 1000;
    setPos(t);
  }

  /** Tap the waveform to jump there, or drag along it to scrub. */
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * len;
  };
  function down(e: PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    jump(at(e));
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) jump(at(e));
  }
  function key(e: KeyboardEvent<HTMLDivElement>) {
    const to = { ArrowLeft: pos - 5000, ArrowRight: pos + 5000, Home: 0, End: len }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    jump(to);
  }

  const label = m.kind === "voice" ? "voice message" : m.name || "audio";
  return (
    <div className={`vp${me ? " me" : ""}`}>
      <button className="vp-btn" onClick={toggle} disabled={failed} aria-label={`${on ? "Pause" : "Play"} ${label}`}>
        <Icon n={on ? "pause" : "play"} c="s20" />
      </button>
      <div className="vp-body">
        {m.kind === "audio" && m.name ? <div className="vp-name" dir="auto">{m.name}</div> : null}
        <div ref={box} className="vp-wave" role="slider" tabIndex={0} aria-label={`Position in ${label}`}
          aria-valuemin={0} aria-valuemax={Math.round(len / 1000)} aria-valuenow={Math.round(pos / 1000)} aria-valuetext={clock(pos)}
          onPointerDown={down} onPointerMove={move} onKeyDown={key} onClick={e => e.stopPropagation()}>
          {levels.map((v, i) => <i key={i} className={i / BARS < done ? "on" : ""} style={{ height: `${Math.round(v * 100)}%` }} />)}
          {len ? <span className="vp-dot" style={{ left: `${done * 100}%` }} /> : null}
        </div>
        <div className="vp-time">{failed ? "Can't play this" : on || pos ? `${clock(pos)} / ${clock(len)}` : clock(len)}</div>
      </div>
      <button className="vp-rate press" onClick={e => { e.stopPropagation(); nextSpeed(); }} disabled={failed}
        aria-label={`Playback speed ${speed}x. Tap to change`}>{speed}×</button>
      {msg ? <VoiceTextArrow {...msg} /> : null}
      <audio ref={audio} src={m.src || undefined} preload="metadata"
        onPlay={() => setOn(true)} onPause={() => setOn(false)}
        onEnded={() => { setOn(false); setPos(0); }}
        onTimeUpdate={e => setPos(e.currentTarget.currentTime * 1000)}
        onLoadedMetadata={e => { const d = e.currentTarget.duration; if (!m.dur && Number.isFinite(d) && d > 0) setLen(d * 1000); }}
        onError={() => { if (m.src) setFailed(true); }} />
    </div>
  );
}
