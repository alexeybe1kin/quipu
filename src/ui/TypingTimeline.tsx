/* Typing before a scheduled message, drawn as a timeline: the bright parts are "typing…", the striped parts are
   pauses. Drag on the bar to draw a pause, tap a pause to take it out. The slider sets the whole length. */
import { useRef, useState } from "react";
import type { PointerEvent } from "react";
import { LENGTHS, autoSecs, clock, durLabel, scalePauses, suggestPauses, tidyPauses } from "../state/typing";
import type { BeforePrefs, Pause } from "../state/typing";
import { Icon } from "./Icons";

const TAP_PX = 6;
const nearest = (secs: number) => LENGTHS.reduce((best, n) => Math.abs(n - secs) < Math.abs(best - secs) ? n : best, LENGTHS[0]);

export function TypingTimeline({ name, draft, p, set }: { name: string; draft: string; p: BeforePrefs; set: (p: BeforePrefs) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; a: number; b: number } | null>(null);
  const { secs, pauses } = p;
  const pct = (t: number) => `${(t / secs) * 100}%`;
  const secAt = (x: number) => {
    const r = bar.current?.getBoundingClientRect();
    return r ? Math.min(secs, Math.max(0, ((x - r.left) / r.width) * secs)) : 0;
  };
  const setSecs = (n: number) => set({ ...p, secs: n, pauses: scalePauses(pauses, secs, n) });
  const setPauses = (list: Pause[]) => set({ ...p, pauses: tidyPauses(list, secs) });

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const t = secAt(e.clientX);
    setDrag({ x0: e.clientX, a: t, b: t });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => { if (drag) setDrag({ ...drag, b: secAt(e.clientX) }); };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    setDrag(null);
    const t = secAt(e.clientX);
    if (Math.abs(e.clientX - drag.x0) >= TAP_PX) { setPauses([...pauses, [drag.a, t]]); return; }
    const hit = pauses.find(([a, b]) => t >= a && t <= b);
    if (hit) { setPauses(pauses.filter(x => x !== hit)); return; }
    const half = Math.max(0.5, secs / 16);
    setPauses([...pauses, [t - half, t + half]]);
  };

  const live = drag && Math.abs(drag.b - drag.a) > 0 ? tidyPauses([[drag.a, drag.b]], secs)[0] : null;
  const typed = secs - pauses.reduce((n, [a, b]) => n + b - a, 0);
  const auto = nearest(autoSecs(draft));
  return (
    <div className="tyl">
      <div className="tyl-top"><span>Typing for <b>{durLabel(secs)}</b></span>
        {draft && auto !== secs ? <button className="mini" onClick={() => setSecs(auto)}>Fit the message ({durLabel(auto)})</button> : null}</div>
      <input className="tyl-len" type="range" min={0} max={LENGTHS.length - 1} step={1} value={LENGTHS.indexOf(secs)}
        onChange={e => setSecs(LENGTHS[Number(e.target.value)])} aria-label="How long typing shows" aria-valuetext={durLabel(secs)} />
      <div className="tyl-bar" ref={bar} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}
        role="img" aria-label={`Typing for ${durLabel(secs)} with ${pauses.length} ${pauses.length === 1 ? "pause" : "pauses"}`}>
        {pauses.map(([a, b]) => <span key={a} className="tyl-off" style={{ left: pct(a), width: pct(b - a) }} />)}
        {live ? <span className="tyl-off live" style={{ left: pct(live[0]), width: pct(live[1] - live[0]) }} /> : null}
        <span className="tyl-end"><Icon n="send" c="s16" /></span>
      </div>
      <div className="tyl-axis"><span>0:00</span><span>{clock(secs / 2)}</span><span>{clock(secs)}</span></div>
      <div className="tyl-chips">
        {pauses.map(([a, b]) => (
          <button key={a} className="tyl-chip" onClick={() => setPauses(pauses.filter(x => x[0] !== a))} aria-label={`Remove the pause from ${clock(a)} to ${clock(b)}`}>
            {clock(a)}–{clock(b)}<Icon n="close" c="s16" /></button>
        ))}
        <button className="mini" onClick={() => setPauses(suggestPauses(secs))}>{pauses.length ? "Shuffle pauses" : "Add pauses for me"}</button>
        {pauses.length ? <button className="mini" onClick={() => setPauses([])}>Clear</button> : null}
      </div>
      <p className="tyl-note">{pauses.length
        ? `${name} sees typing start and stop ${pauses.length} ${pauses.length === 1 ? "time" : "times"} (${durLabel(Math.round(typed))} of typing), then the message arrives.`
        : `${name} sees steady typing, then the message arrives. Drag on the bar to add a pause, tap a pause to remove it.`}</p>
    </div>
  );
}
