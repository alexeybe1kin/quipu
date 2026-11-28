/* Voice note and audio player: play/pause, waveform that fills as it plays, elapsed / total. One plays at a time. */
import { useEffect, useRef, useState } from "react";
import type { Media } from "../core/types";
import { clock } from "./format";
import { Icon } from "./Icons";

const BARS = 36;
const FLAT = 0.25;

/** The <audio> that is playing now, so starting another one pauses it. */
let playing: HTMLAudioElement | null = null;

/** Resample the loudness list to a fixed number of bars (a flat line when there is none). */
function bars(wave?: number[]): number[] {
  if (!wave?.length) return Array.from({ length: BARS }, () => FLAT);
  return Array.from({ length: BARS }, (_, i) => {
    const v = wave[Math.min(wave.length - 1, Math.floor((i / BARS) * wave.length))];
    return Math.min(1, Math.max(0.08, v));
  });
}

export function VoicePlayer({ m, me }: { m: Media; me?: boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [pos, setPos] = useState(0);        // ms
  const [len, setLen] = useState(m.dur ?? 0);
  const [failed, setFailed] = useState(false);
  const levels = bars(m.wave);
  const done = len ? pos / len : 0;

  useEffect(() => () => { if (playing === audio.current) playing = null; }, []);

  function toggle() {
    const a = audio.current;
    if (!a || failed) return;
    if (!a.paused) { a.pause(); return; }
    if (playing && playing !== a) playing.pause();
    playing = a;
    /* NotAllowedError = the browser wants a real tap first; anything else means the file cannot play. */
    a.play().catch((e: unknown) => { if (!(e instanceof DOMException && e.name === "NotAllowedError")) setFailed(true); });
  }

  const label = m.kind === "voice" ? "voice message" : m.name || "audio";
  return (
    <div className={`vp${me ? " me" : ""}`}>
      <button className="vp-btn" onClick={toggle} disabled={failed} aria-label={`${on ? "Pause" : "Play"} ${label}`}>
        <Icon n={on ? "pause" : "play"} c="s20" />
      </button>
      <div className="vp-body">
        {m.kind === "audio" && m.name ? <div className="vp-name" dir="auto">{m.name}</div> : null}
        <div className="vp-wave" aria-hidden="true">
          {levels.map((v, i) => <i key={i} className={i / BARS < done ? "on" : ""} style={{ height: `${Math.round(v * 100)}%` }} />)}
        </div>
        <div className="vp-time">{failed ? "Can't play this" : on || pos ? `${clock(pos)} / ${clock(len)}` : clock(len)}</div>
      </div>
      <audio ref={audio} src={m.src || undefined} preload="metadata"
        onPlay={() => setOn(true)} onPause={() => setOn(false)}
        onEnded={() => { setOn(false); setPos(0); }}
        onTimeUpdate={e => setPos(e.currentTarget.currentTime * 1000)}
        onLoadedMetadata={e => { const d = e.currentTarget.duration; if (Number.isFinite(d) && d > 0) setLen(d * 1000); }}
        onError={() => { if (m.src) setFailed(true); }} />
    </div>
  );
}
