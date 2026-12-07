/* A video in a message, drawn by the app instead of the browser's own controls: before it starts, the first
   frame with a play button and its length; while it plays, one thin bar (play, progress, speed, sound) that hides itself after a moment. A tap on the picture plays or pauses. */
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode, SyntheticEvent } from "react";
import { clock } from "./format";
import { Icon } from "./Icons";
import "../styles/video.css";

const RATES = [1, 1.5, 2];
const HIDE_MS = 2500;
const stop = (e: SyntheticEvent) => e.stopPropagation(); // keep taps and double-taps off the bubble

interface Props {
  src?: string; poster?: string; dur?: number; autoPlay?: boolean; style?: CSSProperties;
  /** Drawn on the corners while the video is not playing (time, where it is from). */
  over?: ReactNode;
  /** Opens the video full screen (the viewer); without it there is no full-screen button. */
  onFull?: () => void;
  cls?: string;
}

export function VideoPlayer({ src, poster, dur, autoPlay, style, over, onFull, cls }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const hide = useRef(0);
  const [started, setStarted] = useState(!!autoPlay);
  const [playing, setPlaying] = useState(false);
  const [bar, setBar] = useState(true);
  const [t, setT] = useState(0);
  const [len, setLen] = useState((dur ?? 0) / 1000);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [failed, setFailed] = useState(false);

  useEffect(() => () => window.clearTimeout(hide.current), []);
  /** Shows the bar, and hides it again after a moment when the video is playing. */
  function wake(isPlaying = playing) {
    setBar(true);
    window.clearTimeout(hide.current);
    if (isPlaying) hide.current = window.setTimeout(() => setBar(false), HIDE_MS);
  }
  function toggle() {
    const v = vid.current;
    if (!v) return;
    setStarted(true);
    if (v.paused) v.play().catch(() => setFailed(true)); else v.pause();
  }
  function seek(to: number) {
    if (vid.current) vid.current.currentTime = to;
    setT(to);
    wake();
  }
  function nextRate() {
    const r = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    if (vid.current) vid.current.playbackRate = r;
    setRate(r);
    wake();
  }
  function full() {
    vid.current?.pause();
    onFull?.();
  }

  if (failed || !src) return <div className="mm" style={style}><span className="mm-miss">Video didn't load</span>{over}</div>;
  return (
    <div ref={box} className={`mm vp${cls ? ` ${cls}` : ""}${started ? " on" : ""}${playing ? " play" : ""}${bar ? "" : " calm"}`} style={style}
      onClick={stop} onDoubleClick={stop} onPointerMove={() => { if (started) wake(); }}>
      <video ref={vid} src={src} poster={poster} preload="metadata" playsInline autoPlay={autoPlay} muted={muted} aria-label="Video"
        onClick={() => { toggle(); wake(!playing); }}
        onPlay={() => { setPlaying(true); wake(true); }} onPause={() => { setPlaying(false); wake(false); }}
        onEnded={() => { setPlaying(false); setStarted(false); setT(0); }}
        onTimeUpdate={e => setT(e.currentTarget.currentTime)}
        onLoadedMetadata={e => { if (Number.isFinite(e.currentTarget.duration)) setLen(e.currentTarget.duration); }}
        onError={() => setFailed(true)} />
      {started ? null : (
        <>
          <button type="button" className="vp-go" onClick={toggle} aria-label="Play video"><Icon n="play" /></button>
          {len ? <span className="mm-dur"><Icon n="camera" c="s14" />{clock(len * 1000)}</span> : null}
          {over}
        </>
      )}
      {started && onFull ? <button type="button" className="vp-full" onClick={full} onPointerDown={stop} aria-label="Full screen"><Icon n="expand" c="s18" /></button> : null}
      {started ? (
        <div className="vp-bar" onPointerDown={stop}>
          <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"}><Icon n={playing ? "pause" : "play"} c="s18" /></button>
          <input type="range" min={0} max={len || 1} step={0.1} value={Math.min(t, len || 1)} onChange={e => seek(Number(e.target.value))}
            aria-label="Position" aria-valuetext={`${clock(t * 1000)} of ${clock(len * 1000)}`}
            style={{ "--p": `${len ? (t / len) * 100 : 0}%` } as CSSProperties} />
          <button type="button" className="vp-r" onClick={nextRate} aria-label={`Speed ${rate}x. Change`}>{rate.toFixed(1)}×</button>
          <button type="button" onClick={() => { setMuted(m => !m); wake(); }} aria-label={muted ? "Sound on" : "Sound off"} aria-pressed={muted}>
            <Icon n={muted ? "mute" : "sound"} c="s18" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
