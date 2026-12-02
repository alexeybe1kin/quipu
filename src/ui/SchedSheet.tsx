/* Send later: quick picks worked out from the current time, or any date and time from the picker.
   The server gets an exact RFC 3339 time with the local offset (it refuses one in the past). */
import { useState } from "react";
import { schedCancel, schedEdit, schedNow, schedule } from "../state/chatActions";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { SRow } from "./SRow";
import { inSentence } from "./format";

const MORNING = 9, EVENING = 21, STEP_MIN = 5;
const pad = (n: number) => String(n).padStart(2, "0");

/** Local time as RFC 3339 with its offset, e.g. 2026-12-03T09:00:00+02:00. */
function rfc3339(d: Date): string {
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-", a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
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

const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function Picker({ c, now }: { c: ChatView; now: Date }) {
  const first = quickPicks(now)[0][1];
  const [date, setDate] = useState(dateValue(first));
  const [time, setTime] = useState(hm(first));
  const when = date && time ? new Date(`${date}T${time}`) : null;
  const ok = !!when && !Number.isNaN(when.getTime()) && when.getTime() > Date.now();
  return (
    <>
      <div className="schedpick">
        <label className="lsname"><span>Date</span>
          <input type="date" value={date} min={dateValue(now)} onChange={e => setDate(e.target.value)} aria-label="Date" /></label>
        <label className="lsname"><span>Time</span>
          <input type="time" value={time} onChange={e => setTime(e.target.value)} aria-label="Time" /></label>
      </div>
      <button className="done lssave" disabled={!ok} onClick={() => when && schedule(c.id, rfc3339(when), whenLabel(when))}>
        {ok && when ? `Schedule for ${inSentence(whenLabel(when))}` : "Pick a time from now on"}</button>
    </>
  );
}

export function SchedSheet({ c }: { c: ChatView }) {
  const { draft } = useStore();
  const [custom, setCustom] = useState(false);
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
  return (
    <>
      <h3>Send later</h3><p className="sd">{draft ? `“${draft}”` : "Type a message first, then pick a time."}</p>
      {quickPicks(now).map(([t, d]) => <SRow key={t} icon="clock" t={t} d={whenLabel(d, now)} onClick={() => schedule(c.id, rfc3339(d), whenLabel(d, now))} />)}
      {custom ? <Picker c={c} now={now} />
        : <SRow icon="calendar" t="Pick date and time" onClick={() => setCustom(true)} />}
    </>
  );
}
