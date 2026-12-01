/* The remaining sheets: send later / scheduled, block, sort, waiting on you, connected apps, priorities, new message. */
import { closeSheet, openChat, openSheet, setNewPf, setSort } from "../state/actions";
import { blockGo, sayHi, schedCancel, schedEdit, schedNow, schedule } from "../state/chatActions";
import { chatById, cx, downSince, isDown, pfsOf } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView, SortKey } from "../state/store";
import { Avatar } from "./Avatar";
import { Icon, PF, PF_KEYS, Pfb } from "./Icons";
import { Radio, SRow } from "./SRow";
import { Connect } from "./Connect";
import { useState } from "react";
import type { Platform } from "../core/types";

export function SchedSheet({ c }: { c: ChatView }) {
  const { draft } = useStore();
  const m = c.msgs.find(x => x.sched);
  if (m && !draft) return (
    <>
      <h3>Scheduled message</h3><p className="sd">“{m.t}” to {c.name}, {m.at.toLowerCase()}</p>
      <SRow icon="pencil" t="Edit" onClick={() => schedEdit(c.id)} />
      <SRow icon="send" t="Send now" onClick={() => schedNow(c.id)} />
      <SRow icon="ban" t="Cancel" onClick={() => schedCancel(c.id)} cls="danger" />
    </>
  );
  return (
    <>
      <h3>Send later</h3><p className="sd">{draft ? `“${draft}”` : "Type a message first, then pick a time."}</p>
      {["Tonight 21:00", "Tomorrow 09:00", "Monday 09:00"].map(t => <SRow key={t} icon="clock" t={t} onClick={() => schedule(c.id, t)} />)}
    </>
  );
}

export function BlockSheet({ c }: { c: ChatView }) {
  const apps = pfsOf(c);
  return (
    <>
      <h3>{c.name}</h3><p className="sd">Pick how far it goes.</p>
      <SRow icon="hide" t="Hide forever" d="Their messages never show here. They aren't told and still see them as delivered" onClick={() => blockGo(c.id, "hide")} />
      {apps.map(p => <SRow key={p} icon="ban" t={`Block on ${PF[p].name}`} d="They can't message or call you there. You can undo it right after" onClick={() => blockGo(c.id, p)} cls="danger" />)}
      {apps.length === 1 ? null
        : <SRow icon="ban" t="Block everywhere" d={`On ${apps.map(p => PF[p].name).join(" and ")}. You can undo it right after`} onClick={() => blockGo(c.id, "all")} cls="danger" />}
      <button className="done" onClick={closeSheet}>Cancel</button>
    </>
  );
}

const SORTS: [SortKey, string, string][] = [["importance", "Importance", "Priority first, emergencies always on top"], ["recent", "Most recent", ""], ["unread", "Unread first", ""]];

export function SortSheet() {
  const { sort } = useStore();
  return <><h3>Sort chats</h3>{SORTS.map(([k, t, d]) => <SRow key={k} icon="sort" t={t} d={d} onClick={() => setSort(k)} right={<Radio on={sort === k} />} />)}</>;
}

const ATTN: [string, string, string, string, "open" | "sayHi"][] = [
  ["maya", "Maya waits 6 h", "so are we doing tonight or not", "Reply", "open"], ["tomas", "Tomás saw you read it", "3 h ago, no reply", "Answer", "open"],
  ["alex", "Alex is new", "3 messages in 40 min", "Review", "open"], ["sam", "Sam is going quiet", "No answer in 3 days", "Say hi", "sayHi"]];

export function AttnSheet() {
  const s = useStore();
  return (
    <>
      <h3>Waiting on you</h3><p className="sd">People who are waiting, or going quiet.</p>
      {ATTN.map(([id, a, b, btn, act]) => {
        const c = chatById(s, id);
        if (!c) return null;
        return (
          <div key={id} className="li"><Avatar c={c} cls="xs" /><div className="tx"><div className="a"><b>{a}</b></div><div className="b">{b}</div></div>
            <button className="mini" onClick={() => (act === "sayHi" ? sayHi(id) : openChat(id))}>{btn}</button></div>
        );
      })}
    </>
  );
}

export function AppsSheet() {
  const s = useStore();
  const [linking, setLinking] = useState<Platform | null>(null);
  return (
    <>
      <h3>Connected apps</h3><p className="sd">One inbox for all of them. Each runs on your own server.</p>
      {PF_KEYS.map(k => {
        const b = s.bridges.find(x => x.pf === k);
        const down = isDown(s, k);
        const state = !b ? "Not set up on your server" : b.unlinked ? "Not connected" : down ? `Disconnected ${downSince(s, k)}`
          : k === "tt" ? "Connected · messages only" : "Connected";
        const action = !b ? null
          : b.unlinked || down ? <button className="mini press" onClick={() => setLinking(k)}>{b.unlinked ? "Connect" : "Reconnect"}</button>
          : <span className="ck"><Icon n="check" c="s20" /></span>;
        return (
          <div key={k}>
            <div className={cx("srow", !b && "off")}><Pfb pf={k} size={36} cls={b ? "" : "off"} />
              <span><div className="t">{PF[k].name}</div><div className="d">{state}</div></span>
              {linking === k ? null : action}
            </div>
            {linking === k ? <Connect pf={k} onClose={() => setLinking(null)} /> : null}
          </div>
        );
      })}
    </>
  );
}

export function PriosSheet() {
  const s = useStore();
  return (
    <>
      <h3>Priorities</h3><p className="sd">4 and 5 show a star in the Inbox and sort first.</p>
      {s.chats.slice().sort((a, b) => b.prio - a.prio).map(c => (
        <button key={c.id} className="li" onClick={() => openSheet("person", c.id)}><Avatar c={c} cls="xs" />
          <div className="tx"><div className="a"><b>{c.name}</b></div></div><span className="prio"><Icon n="star" c="s14" />{c.prio}</span></button>
      ))}
    </>
  );
}

export function NewSheet() {
  const s = useStore();
  return (
    <>
      <h3>New message</h3>
      <label className="srch"><Icon n="search" c="s20" /><input placeholder="Name or number" aria-label="Name or number" /></label>
      <SRow icon="chats" t="New group" d="On WhatsApp or Instagram" onClick={() => openSheet("group")} />
      <div className="sec">People</div>
      {s.chats.slice().sort((a, b) => a.name.localeCompare(b.name)).map(c => (
        <button key={c.id} className="li" onClick={() => openChat(c.id)}><Avatar c={c} cls="xs" pf={c.cur || c.pf} ring={false} />
          <div className="tx"><div className="a"><b>{c.name}</b></div><div className="b">On {pfsOf(c).map(x => PF[x].name).join(" and ")}</div></div></button>
      ))}
      <div className="sec">Someone new? Pick the app</div>
      <div className="pfpick">{PF_KEYS.map(p => (
        <button key={p} className={cx(s.newPf === p && "on")} onClick={() => setNewPf(p)} aria-label={PF[p].name}><Pfb pf={p} size={44} />{PF[p].name}</button>
      ))}</div>
    </>
  );
}
