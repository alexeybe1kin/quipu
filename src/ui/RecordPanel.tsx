/* What a voice message looks like while it is made: the bar over the message box while the button is held, the panel
   once it is locked (live waveform, delete, pause, send), and listening back while it is paused. */
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { discardRec, pauseRec, recSound, resumeRec, sendRec, squeeze, useRecLive } from "../state/recorder";
import { decodeSound, shape } from "./audioWave";
import { clock } from "./format";
import { Icon } from "./Icons";

const LIVE_BARS = 160; // more than the widest panel shows
const BACK_BARS = 48;
const STEP = 5;        // seconds an arrow key jumps

/** Whole seconds that have passed, so the clock never shows a second early. */
const passed = (ms: number) => clock(Math.floor(ms / 1000) * 1000);
const tall = (v: number) => ({ height: `${Math.round(Math.max(0.1, v) * 100)}%` });

/** Held: the time, "Slide to cancel", and the lock above the button. */
export function RecordBar() {
  const { ms } = useRecLive();
  return (
    <>
      <div className="recbar" role="status" aria-label="Recording a voice message">
        <Icon n="mic" c="s20 recdot" /><span className="rec-t">{passed(ms)}</span>
        <span className="rec-slide"><Icon n="chev" c="s16" /><span>Slide to cancel</span></span>
      </div>
      <div className="reclock" aria-hidden="true"><Icon n="lock" c="s20" /><Icon n="chev" c="s16" /></div>
    </>
  );
}

/** Thrown away by sliding: the microphone drops into a bin. */
export function RecordBin() {
  return <span className="recbin" role="status" aria-label="Voice message deleted"><Icon n="mic" c="s20" /><Icon n="trash" /></span>;
}

function Live() {
  const { ms, levels } = useRecLive();
  const first = Math.max(0, levels.length - LIVE_BARS);
  return (
    <div className="recp-top">
      <span className="rec-t" role="timer">{passed(ms)}</span>
      <div className="rec-wave" aria-hidden="true">{levels.slice(first).map((v, i) => <i key={first + i} style={tall(v)} />)}</div>
    </div>
  );
}

/** Paused: play what is there so far, and tap or drag along the waveform to jump. */
function Listen() {
  const { ms, levels } = useRecLive();
  const [sound, setSound] = useState<AudioBuffer | null>(null);
  const [failed, setFailed] = useState(false);
  const [on, setOn] = useState(false);
  const [pos, setPos] = useState(0); // seconds
  const out = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode | null; frame: number } | null>(null);
  const len = sound?.duration ?? ms / 1000;

  useEffect(() => {
    let live = true;
    recSound().then(b => b?.arrayBuffer()).then(b => (b ? decodeSound(b) : null))
      .then(b => { if (live) { setSound(b); setFailed(!b); } }, () => { if (live) setFailed(true); });
    return () => { live = false; hush(); void out.current?.ctx.close(); out.current = null; };
  }, []);

  function hush() {
    const o = out.current;
    if (!o) return;
    cancelAnimationFrame(o.frame);
    if (o.src) { o.src.onended = null; o.src.stop(); o.src = null; }
  }
  function play(at: number) {
    if (!sound) return;
    hush();
    const o = (out.current ??= { ctx: new AudioContext(), src: null, frame: 0 });
    void o.ctx.resume();
    const src = o.ctx.createBufferSource(), began = o.ctx.currentTime;
    src.buffer = sound;
    src.connect(o.ctx.destination);
    src.onended = () => { hush(); setOn(false); setPos(0); };
    src.start(0, at);
    o.src = src;
    const follow = () => { setPos(Math.min(len, at + o.ctx.currentTime - began)); o.frame = requestAnimationFrame(follow); };
    follow();
    setOn(true);
  }
  const toggle = () => { if (on) { hush(); setOn(false); } else play(pos >= len ? 0 : pos); };
  function jump(to: number) {
    const t = Math.min(len, Math.max(0, to));
    setPos(t);
    if (on) play(t);
  }
  const at = (e: PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * len; };
  function key(e: KeyboardEvent) {
    const to = { ArrowLeft: pos - STEP, ArrowRight: pos + STEP, Home: 0, End: len }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    jump(to);
  }

  const bars = sound ? shape(sound, BACK_BARS) : squeeze(levels, BACK_BARS);
  const done = len ? pos / len : 0;
  return (
    <div className="recp-top">
      <button className="ib rec-play" onClick={toggle} disabled={!sound} aria-label={on ? "Pause listening" : "Listen to your recording"}><Icon n={on ? "pause" : "play"} /></button>
      <div className="vp-wave rec-back" role="slider" tabIndex={0} aria-label="Position in your recording" aria-valuemin={0} aria-valuemax={Math.round(len)}
        aria-valuenow={Math.round(pos)} aria-valuetext={passed(pos * 1000)} onKeyDown={key}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); jump(at(e)); }}
        onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) jump(at(e)); }}>
        {bars.map((v, i) => <i key={i} className={i / BACK_BARS < done ? "on" : ""} style={tall(v)} />)}
        <span className="vp-dot" style={{ left: `${done * 100}%` }} />
      </div>
      <span className="rec-t">{failed ? "Can't play" : passed(on || pos ? pos * 1000 : ms)}</span>
    </div>
  );
}

export function RecordPanel({ paused }: { paused: boolean }) {
  return (
    <div className="recp glass" role="group" aria-label="Voice message">
      {paused ? <Listen /> : <Live />}
      <div className="recp-acts">
        <button className="rec-del press" onClick={() => discardRec()} aria-label="Delete recording"><Icon n="trash" /></button>
        {paused ? <button className="rec-main press" onClick={resumeRec}><Icon n="mic" c="s20" />Resume</button>
          : <button className="rec-main press" onClick={pauseRec}><Icon n="pause" c="s20" />Pause</button>}
        <button className="rec-send press" onClick={() => void sendRec()} aria-label="Send voice message"><Icon n="send" /></button>
      </div>
    </div>
  );
}
