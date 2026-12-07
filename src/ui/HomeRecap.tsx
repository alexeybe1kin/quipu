/* Home's two everyday cards: the daily recap (what happened in the last 24 hours, written by the AI, one line per
   chat) and Waiting on you (one-to-one chats where they wrote last and it asks for an answer: a question, or the
   recap says they wait for you).
   Each closes with ×; a closed card comes back only when something newer arrives. */
import { useState } from "react";
import { openChat, openPage } from "../state/actions";
import { closeOnHome, isClosed, refreshRecap } from "../state/recapActions";
import { chatById, cx } from "../state/selectors";
import { useStore } from "../state/store";
import type { AppState, ChatView, MsgView } from "../state/store";
import type { RecapState } from "../core/types";
import { Avatar } from "./Avatar";
import { Icon } from "./Icons";
import { previewLine } from "./format";

const WAIT_DAYS = 7;
const DAY_MS = 86_400_000;
const SHOW = 4;

/** "now", "12 min", "3 h", "2 d" */
export function ago(ts: number, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - ts) / 60_000));
  if (min < 1) return "now";
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} d`;
}

/** The last message a person actually wrote or you sent (not a scheduled one, an app notice or a deleted one). */
const lastReal = (c: ChatView): MsgView | undefined => c.msgs.filter(m => !m.sched && !m.notice && !m.deleted).slice(-1)[0];

const QUESTION = /[?？؟]/;

/** What they wrote since the owner's last message. */
function theirRun(c: ChatView): MsgView[] {
  const real = c.msgs.filter(m => !m.sched && !m.notice && !m.deleted);
  const mine = real.map(m => m.me).lastIndexOf(true);
  return real.slice(mine + 1);
}

/** Does it need an answer? One of their last messages asks a question, or the recap (made after it) says so.
    A sticker, a "see you" or a "what can I say" does not keep someone on the list. */
function asks(c: ChatView, last: MsgView, r: RecapState | null): boolean {
  if (theirRun(c).some(m => QUESTION.test(m.t))) return true;
  const rc = r?.recap;
  return !!rc && rc.at >= (last.ts ?? 0) && rc.items.some(i => i.chat === c.id && i.reply);
}

export interface Waiting { c: ChatView; ts: number; unread: boolean }

/** One-to-one chats where they wrote last in the past week and it asks for an answer, newest first, minus the
    closed ones and `skip`. */
export function waitingOnYou(s: AppState, r: RecapState | null, skip: Set<string>, now = Date.now()): Waiting[] {
  const out: Waiting[] = [];
  for (const c of s.chats) {
    if (c.group || c.archived || c.muted || skip.has(c.id)) continue;
    const m = lastReal(c);
    if (!m || m.me || !m.ts || now - m.ts > WAIT_DAYS * DAY_MS || isClosed(r, `wait:${c.id}`, m.ts) || !asks(c, m, r)) continue;
    out.push({ c, ts: m.ts, unread: c.unread > 0 && !c.peeked }); // a peek is still a read, on your side
  }
  return out.sort((a, b) => b.ts - a.ts);
}

function CloseX({ onClick, label }: { onClick: () => void; label: string }) {
  return <button className="ib hx" onClick={onClick} aria-label={label} title={label}><Icon n="close" c="s18" /></button>;
}

function WaitRow({ w }: { w: Waiting }) {
  const { c } = w;
  return (
    <div className="hr"><Avatar c={c} cls="xs" />
      <button className="hr-t" onClick={() => openChat(c.id)}>
        <span className="a"><b>{c.name}</b> {previewLine(lastReal(c) ?? c.msgs[c.msgs.length - 1])}</span>
        <span className={cx("b wt", w.unread && "un")}>{w.unread ? "Unread" : "Left on read"} · {ago(w.ts)}</span>
      </button>
      <CloseX label={`Hide ${c.name} from Home`} onClick={() => void closeOnHome(`wait:${c.id}`, w.ts, `${c.name} hidden until they write again`)} />
    </div>
  );
}

/** Waiting on you: newest first, four shown, the rest one tap away. */
export function WaitingList({ list }: { list: Waiting[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, SHOW);
  return (
    <>
      {shown.map(w => <WaitRow key={w.c.id} w={w} />)}
      {list.length > SHOW ? <button className="hmore" onClick={() => setAll(!all)}>{all ? "Show less" : `Show ${list.length - SHOW} more`}</button> : null}
    </>
  );
}

function RecapItems({ r }: { r: NonNullable<RecapState["recap"]> }) {
  const s = useStore();
  const [all, setAll] = useState(false);
  const items = r.items.filter(i => chatById(s, i.chat));
  const shown = all ? items : items.slice(0, SHOW);
  return (
    <>
      {shown.map(i => {
        const c = chatById(s, i.chat)!;
        return (
          <button key={i.chat} className="rc-i" onClick={() => openChat(c.id)}>
            <Avatar c={c} cls="xs" />
            <span className="rc-t"><b>{c.name}</b>{i.reply ? <em className="rc-w">Waits for you</em> : null}<span dir="auto">{i.line}</span></span>
          </button>
        );
      })}
      {items.length > SHOW ? <button className="hmore" onClick={() => setAll(!all)}>{all ? "Show less" : `Show ${items.length - SHOW} more`}</button> : null}
    </>
  );
}

/** The daily recap card. Hidden while closed; a new recap (every few hours, or Refresh) shows it again. */
export function RecapCard({ st }: { st: RecapState | null }) {
  if (!st) return null;
  const r = st.recap;
  if (!r && st.error === "noai") {
    return (
      <section className="hsec rc">
        <h4 className="hh"><Icon n="ai" c="s16" />Daily recap</h4>
        <p className="rc-s">Turn on AI to get a short recap of your day here.</p>
        <div className="rc-acts"><button className="mini" onClick={() => openPage("ai")}>Set up AI</button></div>
      </section>
    );
  }
  if (r && isClosed(st, "recap", r.at) && !st.working) return null;
  return (
    <section className="hsec rc" aria-busy={st.working}>
      <h4 className="hh"><Icon n="ai" c="s16" />Daily recap
        <span className="rc-when">{st.working ? "Updating…" : r ? `${ago(r.at)} ago` : ""}</span>
        <span className="rc-btns">
          <button className="mini" disabled={st.working} onClick={() => void refreshRecap()}>Refresh</button>
          {r ? <CloseX label="Hide the recap" onClick={() => void closeOnHome("recap", r.at, "Recap hidden until the next one")} /> : null}
        </span>
      </h4>
      {r ? <p className="rc-s" dir="auto">{r.summary}</p>
        : <p className="rc-s">{st.working ? "Reading the last 24 hours…" : st.error ?? "No recap yet."}</p>}
      {r ? <RecapItems r={r} /> : null}
      {st.error && st.error !== "noai" && r ? <p className="rc-err">The last update failed: {st.error}</p> : null}
    </section>
  );
}
