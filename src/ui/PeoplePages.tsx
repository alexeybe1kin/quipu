/* Settings pages about people: who can reach you in Do not disturb, privacy per chat, priorities and chat lists.
   Every page shows the people a setting is on for, plus a search to add someone, so nothing is hidden in a long list. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { EmergencyEntry } from "../core/types";
import { reason } from "../state/groupActions";
import type { ReactNode } from "react";
import { handleEmergency, openChat, openPage, setOffline } from "../state/actions";
import { setPrio, toggleAi, toggleDndPass, toggleReceipts } from "../state/chatActions";
import { groupPeople, inOrder } from "../state/people";
import { chatById, cx, noReceipts } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Avatar } from "./Avatar";
import { Icon, PF } from "./Icons";
import { SRow, Toggle } from "./SRow";

const SEARCH_MAX = 20;

/** Chats matching a search, people you know first, at most SEARCH_MAX. */
function useFind(q: string, skip: (c: ChatView) => boolean): ChatView[] {
  const { chats, order } = useStore();
  const n = q.trim().toLowerCase();
  if (!n) return [];
  return inOrder(groupPeople(chats, order)).filter(c => !skip(c) && c.name.toLowerCase().includes(n)).slice(0, SEARCH_MAX);
}

function PersonRow({ c, right, onClick }: { c: ChatView; right: ReactNode; onClick?: () => void }) {
  const body = <><Avatar c={c} cls="xs" /><div className="tx"><div className="a"><b>{c.name}</b></div>{c.group ? <div className="b">Group</div> : null}</div>{right}</>;
  return onClick ? <button className="li" onClick={onClick}>{body}</button> : <div className="li">{body}</div>;
}

function Search({ q, setQ, label }: { q: string; setQ: (v: string) => void; label: string }) {
  return <label className="srch"><Icon n="search" c="s20" /><input value={q} onChange={e => setQ(e.target.value)} placeholder={label} aria-label={label} /></label>;
}

/** A per-chat switch: the chats it is on for, then a search to switch it on for someone else. */
function PeopleSwitch({ title, on, flip, empty, add }: { title: string; on: (c: ChatView) => boolean; flip: (id: string) => void; empty: string; add: string }) {
  const { chats } = useStore();
  const [q, setQ] = useState("");
  const list = chats.filter(on).sort((a, b) => a.name.localeCompare(b.name));
  const found = useFind(q, on);
  return (
    <>
      <div className="sec">{title}{list.length ? ` · ${list.length}` : ""}</div>
      {list.length ? list.map(c => <PersonRow key={c.id} c={c} onClick={() => flip(c.id)} right={<Toggle on />} />) : <p className="sd">{empty}</p>}
      <Search q={q} setQ={setQ} label={add} />
      {found.map(c => <PersonRow key={c.id} c={c} onClick={() => { flip(c.id); setQ(""); }} right={<span className="mini">Add</span>} />)}
      {q.trim() && !found.length ? <p className="sd">Nobody else matches</p> : null}
    </>
  );
}

/** "14:05" today, "Yesterday 14:05", else "3 Dec 14:05". */
function when(ts: number): string {
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  return ago === 0 ? hm : ago === 1 ? `Yesterday ${hm}` : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${hm}`;
}

/** Every emergency the AI found, newest first: who, when, why, their words, and whether it is handled. */
function EmergencyLog() {
  const s = useStore();
  const [log, setLog] = useState<EmergencyEntry[] | null>(null);
  const [err, setErr] = useState("");
  const open = s.chats.filter(c => c.flag === "em").map(c => c.id).join();
  useEffect(() => {
    void (async () => { try { setLog(await (await getBackend()).emergencies()); setErr(""); } catch (e) { setErr(reason(e, "Couldn't load the log")); } })();
  }, [open]);
  return (
    <>
      <div className="sec">Log{log?.length ? ` · ${log.length}` : ""}</div>
      {err ? <p className="sd ask-err" role="alert">{err}</p> : null}
      {log && !log.length ? <p className="sd">No emergencies yet. When the AI rates a message an emergency, it shows here.</p> : null}
      {log?.map(e => {
        const c = chatById(s, e.chat);
        return (
          <div key={e.id} className={cx("emlog", !e.handled && "open")}>
            <button className="emlog-main" onClick={() => c && openChat(c.id)} disabled={!c}>
              {c ? <Avatar c={c} cls="xs" /> : <span className="sq"><Icon n="siren" /></span>}
              <span className="emlog-tx"><span className="emlog-top"><b>{c?.name ?? e.name}</b><span>{PF[e.pf]?.name} · {when(e.ts)}</span></span>
                <span className="emlog-why">{e.reason}</span>{e.quote ? <q>{e.quote}</q> : null}</span>
            </button>
            {e.handled ? <span className="emlog-st"><Icon n="check" c="s14" />Handled</span>
              : <button className="kbtn" onClick={() => handleEmergency(e.chat)}>Mark handled</button>}
          </div>
        );
      })}
    </>
  );
}

export function EmergencyPage() {
  return (
    <>
      <p className="sd">The AI reads new messages as they arrive. When one is an emergency, it comes through every mode, is sent to your phone and stays pinned on Home until you mark it handled.</p>
      <div className="sec">What counts as an emergency</div>
      <SRow icon="siren" t="Someone in danger or asking for urgent help" d="An accident, someone hurt or ill, a crime, a family crisis, “call me now, it's urgent”. Not deadlines, plans, sales or jokes. Chats the AI can't read are never checked" />
      <EmergencyLog />
      <PeopleSwitch title="People who can always reach you" on={c => !!c.dndPass} flip={toggleDndPass}
        empty="Nobody yet. Add family or anyone who must reach you." add="Add someone" />
    </>
  );
}

export function PrivacyPage() {
  const { modes } = useStore();
  return (
    <>
      <div className="sec">Everywhere</div>
      <SRow icon="cloud" t="Appear offline" d="Nobody sees you online, typing or reading" onClick={() => setOffline(!modes.offline)} right={<Toggle on={modes.offline} />} />
      <SRow icon="eyeoff" t="Peek" d="Open a chat from its menu with Peek to read without sending read receipts" />
      <PeopleSwitch title="No read receipts for" on={noReceipts} flip={toggleReceipts}
        empty="Everyone sees when you read their messages." add="Turn off read receipts for…" />
      <PeopleSwitch title="AI can't read" on={c => !!c.aiOff} flip={toggleAi}
        empty="AI can read every chat for answers and emergency checks." add="Keep a chat away from AI…" />
    </>
  );
}

function Stars({ c }: { c: ChatView }) {
  return (
    <span className="pstars" role="radiogroup" aria-label={`Priority of ${c.name}`}>
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n} role="radio" aria-checked={c.prio === n} aria-label={`${n} of 5`} className={cx(n <= c.prio && "on")}
          onClick={() => setPrio(c.id, c.prio === n ? 0 : n)}><Icon n="star" c="s18" /></button>
      ))}
    </span>
  );
}

export function PriosPage() {
  const { chats } = useStore();
  const [q, setQ] = useState("");
  const ranked = chats.filter(c => c.prio > 0).sort((a, b) => b.prio - a.prio || a.name.localeCompare(b.name));
  const found = useFind(q, c => c.prio > 0);
  const top = ranked.filter(c => c.prio >= 4);
  const rest = ranked.filter(c => c.prio < 4);
  return (
    <>
      <p className="sd">4 and 5 stars sort first with Importance and show a star in your chats. Tap a star again to clear it.</p>
      <div className="sec">Most important{top.length ? ` · ${top.length}` : ""}</div>
      {top.length ? top.map(c => <PersonRow key={c.id} c={c} right={<Stars c={c} />} />) : <p className="sd">Nobody with 4 or 5 stars yet.</p>}
      {rest.length ? <><div className="sec">Also ranked · {rest.length}</div>{rest.map(c => <PersonRow key={c.id} c={c} right={<Stars c={c} />} />)}</> : null}
      <div className="sec">Rank someone</div>
      <Search q={q} setQ={setQ} label="Search people" />
      {found.map(c => <PersonRow key={c.id} c={c} right={<Stars c={c} />} />)}
      {q.trim() && !found.length ? <p className="sd">Nobody else matches</p> : null}
    </>
  );
}

export function FoldersPage() {
  const { lists } = useStore();
  return (
    <>
      <p className="sd">Your own lists show as chips above your chats, next to All, Unread and Groups.</p>
      <div className="sec">Your lists{lists.length ? ` · ${lists.length}` : ""}</div>
      {lists.length ? lists.map(l => (
        <button key={l.id} className="srow" onClick={() => openPage("list", l.id, "folders")}>
          <span className="sq"><Icon n="folder" /></span>
          <span><div className="t">{l.name}</div><div className="d">{l.chats.length} chat{l.chats.length === 1 ? "" : "s"}</div></span>
          <Icon n="chev" c="s18" />
        </button>
      )) : <p className="sd">No lists yet. Make one for Family, Friends or Work.</p>}
      <SRow icon="plus" t="New list" onClick={() => openPage("list", undefined, "folders")} />
    </>
  );
}
