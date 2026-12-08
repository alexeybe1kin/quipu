/* Typing before a scheduled message, as a timeline: bright blocks are "typing…", the gaps between them are pauses,
   and the arrow at the end is the message going out. In Custom you set the whole time and each pause exactly, or
   drag on the bar to draw a pause; in Auto the bar only shows what the server worked out. */
import { useRef, useState } from "react";
import type { PointerEvent } from "react";
import { MAX_TYPING_SECS, clock, durLabel, parseClock, scalePauses, tidyPauses } from "../state/typing";
import type { BeforePrefs, Pause } from "../state/typing";
import { Icon } from "./Icons";

const TAP_PX = 6;

/** The bar. With `onDraw` it takes a drag (a new pause) and a tap on a pause (removes it). */
export function TypingBar({ secs, pauses, onChange }: { secs: number; pauses: Pause[]; onChange?: (p: Pause[]) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; a: number; b: number } | null>(null);
  const pct = (t: number) => `${(t / secs) * 100}%`;
  const secAt = (x: number) => {
    const r = bar.current?.getBoundingClientRect();
    return r ? Math.min(secs, Math.max(0, ((x - r.left) / r.width) * secs)) : 0;
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const t = secAt(e.clientX);
    setDrag({ x0: e.clientX, a: t, b: t });
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag || !onChange) return;
    setDrag(null);
    const t = secAt(e.clientX);
    if (Math.abs(e.clientX - drag.x0) >= TAP_PX) { onChange(tidyPauses([...pauses, [drag.a, t]], secs)); return; }
    const hit = pauses.find(([a, b]) => t >= a && t <= b);
    if (hit) onChange(pauses.filter(x => x !== hit));
  };
  const shown = drag && Math.abs(drag.b - drag.a) >= 1 ? tidyPauses([...pauses, [drag.a, drag.b]], secs) : pauses;
  const edges = [0, ...shown.flat(), secs];
  const blocks = edges.reduce<Pause[]>((out, t, i) => (i % 2 ? [...out, [edges[i - 1], t]] : out), []);
  const handlers = onChange ? { onPointerDown: down, onPointerMove: (e: PointerEvent<HTMLDivElement>) => { if (drag) setDrag({ ...drag, b: secAt(e.clientX) }); }, onPointerUp: up, onPointerCancel: () => setDrag(null) } : {};
  return (
    <div className="tyl-wrap">
      <div className={onChange ? "tyl-bar edit" : "tyl-bar"} ref={bar} {...handlers} role="img"
        aria-label={`Typing for ${durLabel(secs)} with ${pauses.length} ${pauses.length === 1 ? "pause" : "pauses"}`}>
        {blocks.map(([a, b]) => <span key={a} className="tyl-on" style={{ left: pct(a), width: pct(b - a) }} />)}
      </div>
      <span className="tyl-end"><Icon n="send" c="s16" /></span>
    </div>
  );
}

/** A time you type: "0:45", "1:30" or plain seconds. Kept when it is a time, put back when it is not. */
export function TimeField({ value, label, onSet }: { value: number; label: string; onSet: (secs: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => { const n = text === null ? null : parseClock(text); setText(null); if (n !== null && n !== value) onSet(n); };
  return <input className="tyl-time" inputMode="numeric" value={text ?? clock(value)} aria-label={label}
    onFocus={e => e.target.select()} onChange={e => setText(e.target.value)} onBlur={done} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}

export function TypingCustom({ p, set }: { p: BeforePrefs; set: (p: BeforePrefs) => void }) {
  const { secs, pauses } = p;
  const setSecs = (n: number) => { const to = Math.min(MAX_TYPING_SECS, Math.max(5, n)); set({ ...p, secs: to, pauses: scalePauses(pauses, secs, to) }); };
  const setPauses = (list: Pause[]) => set({ ...p, pauses: tidyPauses(list, secs) });
  const edit = (i: number, side: 0 | 1, n: number) => setPauses(pauses.map((x, k): Pause => k !== i ? x : side === 0 ? [n, Math.max(n + 1, x[1])] : [Math.min(x[0], n - 1), n]));
  const add = () => {
    const from = pauses.length ? pauses[pauses.length - 1][1] + Math.max(2, Math.round(secs / 10)) : Math.round(secs / 3);
    const len = Math.max(2, Math.round(secs / 12));
    setPauses([...pauses, from + len < secs ? [from, from + len] : [Math.round(secs / 2), Math.round(secs / 2) + len]]);
  };
  return (
    <div className="tyl">
      <label className="tyl-row"><span>Typing time</span><TimeField value={secs} label="Typing time" onSet={setSecs} /><em>up to 15:00</em></label>
      <TypingBar secs={secs} pauses={pauses} onChange={setPauses} />
      {pauses.map(([a, b], i) => (
        <div key={a} className="tyl-row"><span>Pause {i + 1}</span>
          <TimeField value={a} label={`Pause ${i + 1} starts`} onSet={n => edit(i, 0, n)} /><i>to</i>
          <TimeField value={b} label={`Pause ${i + 1} ends`} onSet={n => edit(i, 1, n)} />
          <button className="ib tyl-x" onClick={() => setPauses(pauses.filter((_, k) => k !== i))} aria-label={`Remove pause ${i + 1}`}><Icon n="close" c="s18" /></button>
        </div>
      ))}
      <button className="tyl-add" onClick={add}><Icon n="plus" c="s18" />Add a pause</button>
      <p className="tyl-note">Type the times, or drag on the bar to draw a pause and tap a pause to remove it.</p>
    </div>
  );
}

export function TypingAuto({ secs, pauses, why, loading, empty }: { secs: number; pauses: Pause[]; why: string; loading: boolean; empty: boolean }) {
  if (empty) return <div className="tyl"><p className="tyl-note">Write the message and Quipu works out how long typing shows and where it stops.</p></div>;
  return (
    <div className={loading ? "tyl wait" : "tyl"}>
      <div className="tyl-row"><span>{loading ? "Reading the message…" : why || "Worked out from the message"}</span>
        <b>{clock(secs)}</b><em>{pauses.length ? `${pauses.length} ${pauses.length === 1 ? "pause" : "pauses"}` : "no pauses"}</em></div>
      <TypingBar secs={secs} pauses={pauses} />
    </div>
  );
}
