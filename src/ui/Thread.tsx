/* The message list: day dividers from `ts`, app notices, sender names in groups, bubbles, typing dots. */
import type { ReactNode } from "react";
import { mergeFixes } from "../core/fixes";
import type { ChatView, MsgView } from "../state/store";
import { Bubble } from "./Bubble";
import { dayLabel, dayStart } from "./format";
import { Emo } from "./Emoji";

/** Two messages sit in one run (no name repeat, tail only on the last) when the same person sent both. */
const sameRun = (a?: MsgView, b?: MsgView): boolean =>
  !!a && !!b && !a.notice && !b.notice && !!a.me === !!b.me && (a.me || a.who === b.who);

export function Thread({ c }: { c: ChatView }) {
  const out: ReactNode[] = [];
  const msgs = mergeFixes(c.msgs); // "word*" goes into the message it corrects
  /* Messages without `ts` (sample data) belong to the day before them, and to today at the top. */
  let day: number | undefined;
  const days = msgs.map(m => (day = m.ts ? dayStart(m.ts) : day ?? dayStart(Date.now())));
  msgs.forEach((m, i) => {
    const prev = msgs[i - 1], next = msgs[i + 1];
    const newDay = i === 0 || days[i] !== days[i - 1];
    if (newDay) out.push(<div key={`d-${m.id}`} className="day" role="separator">{dayLabel(days[i])}</div>);
    if (m.notice) { out.push(<div key={m.id} id={`m-${m.id}`} className="notice" dir="auto"><Emo t={m.t} /></div>); return; }
    const nextBreaks = !next || days[i + 1] !== days[i] || !sameRun(m, next);
    const showName = !!c.group && !m.me && (newDay || !sameRun(prev, m));
    out.push(<Bubble key={m.id} c={c} m={m} showName={showName} tail={nextBreaks && !m.sched && !(c.typing && !next && !m.me)} />);
  });
  if (!msgs.length) out.push(<div key="d-empty" className="day">Today</div>);
  return (
    <>
      {out}
      {c.typing ? <div className="m typing last"><span className="dots"><i /><i /><i /></span></div> : null}
    </>
  );
}
