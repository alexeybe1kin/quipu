/* Open chat: thread with bubbles and system cards, glass top bar, pinned bar (emergency, peek, streak), composer. */
import { useLayoutEffect, useRef } from "react";
import { back, openSheet, sendSeen, toast } from "../state/actions";
import { ghost, pushy, sayHi, applySuggestion, streakNow } from "../state/chatActions";
import { cx, held, isEm, pfsOf } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Avatar } from "./Avatar";
import { Composer } from "./Composer";
import { Icon, Logo, PF } from "./Icons";

function Messages({ c }: { c: ChatView }) {
  const multi = !!c.pfs;
  return (
    <>
      {c.msgs.map((m, i) => {
        const nx = c.msgs[i + 1], lastInGroup = !nx || !!nx.me !== !!m.me;
        const tick = m.sched ? <Icon n="clock" c="s16" /> : m.me ? <span className="tk"><Icon n={m.read ? "checks" : "check"} c="s16" /></span> : null;
        return (
          <div key={m.id} className={cx("m", m.me && "me", lastInGroup && !m.sched && !c.typing && "last", m.sched && "sched", m.fresh && "new")}
            onClick={m.sched ? () => openSheet("sched", c.id) : undefined}>
            {m.t}<span className="meta">{multi && m.pf ? <Logo pf={m.pf} cls="pfm" /> : null}{m.at}{tick}</span>
          </div>
        );
      })}
      {c.typing ? <div className="m typing last"><span className="dots"><i /><i /><i /></span></div> : null}
    </>
  );
}

function Cards({ c }: { c: ChatView }) {
  if (c.flag === "new") return (
    <div className="sys"><b>New sender, pushy</b>
      <div className="d">Alex wrote 3 times in 40 min on Instagram. Read receipts are held, he can't see you read this.</div>
      <div className="row"><button onClick={() => pushy("reply")}>Reply</button><button onClick={() => pushy("mute")}>Mute 1 day</button>
        <button onClick={() => openSheet("block", "alex")}>Block</button></div></div>
  );
  if (c.flag === "seen") return (
    <div className="sys"><b>He saw you read this 3 h ago</b><div className="d">Tomás knows you read “are you coming on saturday?”</div>
      <div className="row"><button className="w" onClick={() => applySuggestion("Yes! What time?")}>Answer now</button>
        <button onClick={() => ghost("later")}>Remind me at 20:00</button><button onClick={() => ghost("stop")}>Stop</button></div></div>
  );
  if (c.flag === "quiet") return (
    <div className="sys"><b>Sam hasn't answered in 3 days</b><div className="d">You usually talk every few days</div>
      <div className="row"><button className="w" onClick={() => sayHi("sam")}>Say hi</button>
        <button onClick={() => toast("OK, Sam won't show as going quiet")}>Not now</button></div></div>
  );
  return null;
}

function PinBar({ c, kind }: { c: ChatView; kind: "em" | "peek" | "streak" }) {
  if (kind === "em") return (
    <div className="pinb glass"><Avatar c={c} cls="xs" />
      <div className="t"><b>Needs you now · rated by AI</b><span>{(c.msgs[2] || c.msgs[c.msgs.length - 1])?.t}</span></div>
      <button className="pbtn press" onClick={() => toast(`Opening ${PF[c.pf].name} to call ${c.name}`)}><Icon n="phone" c="s18" />Call</button></div>
  );
  if (kind === "peek") return (
    <div className="pinb glass"><span className="ln" /><div className="t"><b>Peeking</b><span>{c.name} doesn't know you read this</span></div>
      <button className="pbtn press" onClick={sendSeen}>Send seen</button></div>
  );
  return (
    <div className="pinb glass"><span className="ln" /><div className="t"><b>Streak {c.streak} days</b><span>Send something before 21:00 to keep it</span></div>
      <button className="pbtn press" onClick={streakNow}><Icon n="flame" c="s18" />Send</button></div>
  );
}

export function Chat({ c }: { c: ChatView }) {
  const s = useStore();
  const thread = useRef<HTMLDivElement>(null);
  const multi = !!c.pfs;
  const pin = isEm(c, s) ? "em" : s.peek === c.id ? "peek" : c.streak ? "streak" : null;
  const sug = !c.sugOff && !!c.suggest && !s.draft;
  const cur = c.cur || c.pf;
  const status = c.typing ? "typing…" : multi ? `on ${pfsOf(c).map(p => PF[p].name).join(" and ")}`
    : `${PF[c.pf].name} · ${held(c, s) ? "read receipts held" : "last seen recently"}`;
  useLayoutEffect(() => {
    const t = thread.current;
    if (t) t.scrollTop = t.scrollHeight;
  }, [c.msgs.length, c.typing, pin, c.flag]);
  return (
    <>
      <div ref={thread} className={cx("thread", pin && "pinned", sug && "sug")} id="thread">
        <div className="msgs"><div className="day">Today</div><Messages c={c} /><Cards c={c} /></div>
      </div>
      <div className="ctop">
        <button className="gc glass back press" onClick={back} aria-label="Back"><Icon n="back" /></button>
        <button className="who glass" onClick={() => openSheet("person", c.id)}><Avatar c={c} cls="sm" pf={cur} />
          <div><div className="nm">{c.name}</div><div className="st">{status}</div></div></button>
        <div className="gp glass">
          <button onClick={() => toast(`Calls open in ${PF[cur].name}`)} aria-label="Call"><Icon n="phone" /></button>
          <button onClick={() => openSheet("chatmenu", c.id)} aria-label="More"><Icon n="more" /></button>
        </div>
      </div>
      {pin ? <PinBar c={c} kind={pin} /> : null}
      <Composer c={c} />
    </>
  );
}
