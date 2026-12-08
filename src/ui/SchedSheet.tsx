/* Send later: quick picks worked out from the current time, or any date and time from the picker.
   The server gets an exact RFC 3339 time with the local offset (it refuses one in the past). */
import { useState } from "react";
import { schedCancel, schedEdit, schedNow, schedule, setDraft } from "../state/chatActions";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { SRow, Toggle } from "./SRow";
import { Icon } from "./Icons";
import type { IconName } from "./Icons";
import { BEFORE_SECS, askFor, autoSecs, beforePrefs, durLabel, saveBeforePrefs } from "../state/typing";
import type { BeforePick, BeforePrefs } from "../state/typing";
import type { TypingAsk } from "../core/types";
import { inSentence } from "./format";

const MORNING = 9, EVENING = 21, STEP_MIN = 5;
const pad = (n: number) => String(n).padStart(2, "0");

/** Local time as RFC 3339 with its offset, e.g. 2026-12-03T09:00:00+02:00. */
function rfc3339(d: Date): string {
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-", a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const at = (base: Date, days: number, h: number, m = 0) => { const d = dayStart(base); d.setDate(d.getDate() + days); d.setHours(h, m); return d; };
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** "Today 15:40", "Tomorrow 09:00", "Mon 09:00" within a week, else "Tue 15 Dec, 09:00". */
export function whenLabel(d: Date, now = new Date()): string {
  const days = Math.round((dayStart(d).getTime() - dayStart(now).getTime()) / 864e5);
  if (days === 0) return `Today ${hm(d)}`;
  if (days === 1) return `Tomorrow ${hm(d)}`;
  if (days < 7) return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${hm(d)}`;
  return `${d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}, ${hm(d)}`;
}

/** Waiting for the other person instead of the clock: what the server reads, the row title, the row's second line. */
const WAITS: [string, IconName, string, string][] = [
  ["reply", "reply", "When they reply", "Goes out right after their next message"],
  ["read", "checks", "When they read your message", "Goes out when they open what you sent"],
  ["typing", "pencil", "When they start typing", "Goes out as soon as they begin to write"],
];

/** The one-tap times that make sense right now. */
function quickPicks(now: Date): [string, Date][] {
  const soon = new Date(now.getTime() + 3600e3);
  soon.setMinutes(Math.ceil(soon.getMinutes() / STEP_MIN) * STEP_MIN, 0, 0);
  const out: [string, Date][] = [["In 1 hour", soon]];
  if (now.getHours() < EVENING - 1) out.push(["Tonight", at(now, 0, EVENING)]);
  out.push(["Tomorrow morning", at(now, 1, MORNING)]);
  const toMonday = (8 - now.getDay()) % 7 || 7;
  if (toMonday > 1) out.push(["Monday morning", at(now, toMonday, MORNING)]);
  return out;
}

const DAYS_AHEAD = 60;
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 / STEP_MIN }, (_, i) => i * STEP_MIN);
const dayName = (d: Date, i: number) => i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** Day, hour and minute as the app's own lists (24-hour clock), so it looks the same on every device. */
function Picker({ c, now, ask }: { c: ChatView; now: Date; ask?: TypingAsk }) {
  const first = quickPicks(now)[0][1];
  const [day, setDay] = useState(Math.round((dayStart(first).getTime() - dayStart(now).getTime()) / 864e5));
  const [h, setH] = useState(first.getHours());
  const [min, setMin] = useState(first.getMinutes());
  const when = at(now, day, h, min);
  const ok = when.getTime() > Date.now();
  const num = (set: (n: number) => void) => (e: { target: { value: string } }) => set(Number(e.target.value));
  return (
    <>
      <div className="schedpick">
        <label className="lsname schedday"><span>Day</span>
          <select value={day} onChange={num(setDay)} aria-label="Day">
            {Array.from({ length: DAYS_AHEAD }, (_, i) => <option key={i} value={i}>{dayName(at(now, i, 12), i)}</option>)}</select></label>
        <label className="lsname"><span>Hour</span>
          <select value={h} onChange={num(setH)} aria-label="Hour">{HOURS.map(n => <option key={n} value={n}>{pad(n)}</option>)}</select></label>
        <label className="lsname"><span>Minute</span>
          <select value={min} onChange={num(setMin)} aria-label="Minute">{MINUTES.map(n => <option key={n} value={n}>{pad(n)}</option>)}</select></label>
      </div>
      <button className="done lssave" disabled={!ok} onClick={() => schedule(c.id, rfc3339(when), whenLabel(when), ask)}>
        {ok ? `Schedule for ${inSentence(whenLabel(when))}` : "Pick a time from now on"}</button>
    </>
  );
}

/** Typing shown before the message goes out: off, a length worked out from the text, or a set length. */
function TypingFirst({ c, draft, p, set }: { c: ChatView; draft: string; p: BeforePrefs; set: (p: BeforePrefs) => void }) {
  const ask = askFor(p, draft);
  const pick = (v: string) => set({ ...p, pick: (v === "off" || v === "auto" ? v : Number(v)) as BeforePick });
  return (
    <>
      <label className="srow typrow">
        <span className="sq"><Icon n="pencil" /></span>
        <span><div className="t">Typing first</div>
          <div className="d">{ask ? `${c.name} sees you typing for ${durLabel(ask.secs)} before it arrives` : "Nothing shows before it arrives"}</div></span>
        <select value={String(p.pick)} onChange={e => pick(e.target.value)} aria-label="Typing first">
          <option value="off">Off</option>
          <option value="auto">Auto{draft ? ` (${durLabel(autoSecs(draft))})` : ""}</option>
          {BEFORE_SECS.map(n => <option key={n} value={n}>{durLabel(n)}</option>)}
        </select>
      </label>
      {ask ? <SRow icon="reply" t="Start and stop" d="Pauses in between, like deleting and writing again" onClick={() => set({ ...p, rewrite: !p.rewrite })} right={<Toggle on={p.rewrite} />} /> : null}
    </>
  );
}

export function SchedSheet({ c }: { c: ChatView }) {
  const { draft } = useStore();
  const [custom, setCustom] = useState(false);
  const [typ, setTyp] = useState(beforePrefs);
  const setTyping = (p: BeforePrefs) => { setTyp(p); saveBeforePrefs(p); };
  const m = c.msgs.find(x => x.sched);
  if (m && !draft) return (
    <>
      <h3>Scheduled message</h3><p className="sd">“{m.t}” to {c.name}, {inSentence(m.at)}</p>
      <SRow icon="pencil" t="Edit" onClick={() => void schedEdit(c.id)} />
      <SRow icon="send" t="Send now" onClick={() => void schedNow(c.id)} />
      <SRow icon="ban" t="Cancel" onClick={() => void schedCancel(c.id)} cls="danger" />
    </>
  );
  const now = new Date();
  const ask = draft ? askFor(typ, draft) : undefined;
  const after = ask ? new Date(now.getTime() + (ask.secs + 3) * 1000) : null;
  return (
    <>
      <h3>Send later</h3>
      <label className="lsname schedmsg"><span>Message to {c.name}</span>
        <textarea value={draft} rows={3} dir="auto" placeholder="Write the message here" autoFocus={!draft} onChange={e => setDraft(e.target.value)} aria-label="Message" /></label>
      <TypingFirst c={c} draft={draft} p={typ} set={setTyping} />
      {ask && after ? <SRow icon="send" t="Send after the typing" d={`In ${durLabel(ask.secs)}`} onClick={() => schedule(c.id, rfc3339(after), whenLabel(after, now), ask)} /> : null}
      {quickPicks(now).map(([t, d]) => <SRow key={t} icon="clock" t={t} d={whenLabel(d, now)} onClick={() => schedule(c.id, rfc3339(d), whenLabel(d, now), ask)} />)}
      {custom ? <Picker c={c} now={now} ask={ask} />
        : <SRow icon="calendar" t="Pick date and time" onClick={() => setCustom(true)} />}
      <p className="sd schedor">Or wait for {c.group ? "someone" : c.name}</p>
      {WAITS.map(([k, icon, t, d]) => <SRow key={k} icon={icon} t={t} d={ask ? `${d}, after ${durLabel(ask.secs)} of typing` : d} onClick={() => schedule(c.id, `when:${k}`, t, ask)} />)}
    </>
  );
}
