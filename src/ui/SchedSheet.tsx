/* Send later: the message, a date and time, typing shown first if wanted, or waiting for the other person.
   The server gets an exact RFC 3339 time with the local offset (it refuses one in the past). */
import { useState } from "react";
import { schedCancel, schedEdit, schedNow, schedule, setDraft } from "../state/chatActions";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { SRow } from "./SRow";
import { Icon } from "./Icons";
import type { IconName } from "./Icons";
import { MAX_WAIT_SECS, askFor, beforePrefs, durLabel, saveBeforePrefs, saveWaitPrefs, useAutoPlan, waitLabel, waitPrefs } from "../state/typing";
import type { BeforePrefs, TypingMode } from "../state/typing";
import { TimeField, TypingAuto, TypingCustom } from "./TypingTimeline";
import { cx } from "../state/selectors";
import type { TypingAsk } from "../core/types";
import { inSentence } from "./format";

const STEP_MIN = 5;
const pad = (n: number) => String(n).padStart(2, "0");

/** Local time as RFC 3339 with its offset, e.g. 2026-12-03T09:00:00+02:00. */
function rfc3339(d: Date): string {
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-", a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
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
const WAITS: [string, IconName, string, string, string][] = [
  ["reply", "reply", "When they reply", "Goes out right after their next message", "after their next message"],
  ["read", "checks", "When they read your message", "Goes out when they open what you sent", "after they open what you sent"],
  ["typing", "pencil", "When they start typing", "Goes out as soon as they begin to write", "after they begin to write"],
];

const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function Picker({ c, now, ask }: { c: ChatView; now: Date; ask?: TypingAsk }) {
  const [first] = useState(() => { const d = new Date(now.getTime() + 3600e3); d.setMinutes(Math.ceil(d.getMinutes() / STEP_MIN) * STEP_MIN, 0, 0); return d; });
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
      <button className="done lssave" disabled={!ok} onClick={() => when && schedule(c.id, rfc3339(when), whenLabel(when), ask)}>
        {ok && when ? `Schedule for ${inSentence(whenLabel(when))}` : "Pick a time from now on"}</button>
    </>
  );
}

const MODES: [TypingMode, string][] = [["off", "Off"], ["auto", "Auto"], ["custom", "Custom"]];

export function SchedSheet({ c }: { c: ChatView }) {
  const { draft } = useStore();
  const [typ, setTyp] = useState(beforePrefs);
  const setTyping = (p: BeforePrefs) => { setTyp(p); saveBeforePrefs(p); };
  const [wait, setWait] = useState(waitPrefs);
  const setWaiting = (a: number, b: number) => { const w: [number, number] = [Math.min(a, MAX_WAIT_SECS), Math.min(b, MAX_WAIT_SECS)]; setWait(w); saveWaitPrefs(w); };
  const auto = useAutoPlan(draft, typ.mode === "auto");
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
  const ask = draft.trim() || typ.mode === "custom" ? askFor(typ, draft, auto.plan) : undefined;
  const after = ask ? new Date(now.getTime() + (ask.secs + 3) * 1000) : null;
  return (
    <>
      <h3>Send later</h3>
      <label className="lsname schedmsg"><span>Message to {c.name}</span>
        <textarea value={draft} rows={3} dir="auto" placeholder="Write the message here" autoFocus={!draft} onChange={e => setDraft(e.target.value)} aria-label="Message" /></label>
      <Picker c={c} now={now} ask={ask} />
      <div className="tymode"><span className="sq"><Icon n="pencil" /></span>
        <span><div className="t">Typing mode</div>
          <div className="d">{ask ? `${c.name} sees you typing for ${durLabel(ask.secs)}, then it arrives` : typ.mode === "off" ? "The message just arrives" : "Write the message to see the plan"}</div></span>
        <div className="tyseg" role="radiogroup" aria-label="Typing mode">
          {MODES.map(([k, t]) => <button key={k} role="radio" aria-checked={typ.mode === k} className={cx(typ.mode === k && "on")} onClick={() => setTyping({ ...typ, mode: k })}>{t}</button>)}</div>
      </div>
      {typ.mode === "auto" ? <TypingAuto secs={ask?.secs ?? 0} pauses={ask?.pauses ?? []} why={auto.plan?.why ?? ""} loading={auto.loading} empty={!draft.trim()} /> : null}
      {typ.mode === "custom" ? <TypingCustom p={typ} set={setTyping} /> : null}
      {ask && after ? <SRow icon="send" t="Start typing now" d={`The message goes out in ${durLabel(ask.secs)}`} onClick={() => schedule(c.id, rfc3339(after), whenLabel(after, now), ask)} /> : null}
      <p className="sd schedor">Or wait for {c.group ? "someone" : c.name}</p>
      <div className="schedwait"><span className="sq"><Icon n="clock" /></span>
        <span><div className="t">Then wait</div>
          <div className="d">{wait[1] === 0 ? "No wait: it goes out at once" : wait[0] === wait[1] ? `Exactly ${waitLabel(wait)}` : `A random time, ${waitLabel(wait)}`}</div></span>
        <TimeField value={wait[0]} label="Shortest wait" onSet={n => setWaiting(n, Math.max(n, wait[1]))} /><i>to</i>
        <TimeField value={wait[1]} label="Longest wait" onSet={n => setWaiting(Math.min(n, wait[0]), n)} />
      </div>
      {WAITS.map(([k, icon, t, d, tail]) => <SRow key={k} icon={icon} t={t}
        d={`${wait[1] ? `Goes out ${waitLabel(wait)} ${tail}` : d}${ask ? `, after ${durLabel(ask.secs)} of typing` : ""}`}
        onClick={() => schedule(c.id, `when:${k}`, t, ask, wait[1] ? wait : undefined)} />)}
    </>
  );
}
