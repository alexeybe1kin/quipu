/* One Inbox row: swipe right = read/unread, left = mute/unmute; hold or right-click for the row sheet. */
import { useRef } from "react";
import type { PointerEvent as RPointerEvent } from "react";
import { openChat, openSheet } from "../state/actions";
import { swipeDone } from "../state/chatActions";
import { cx, last } from "../state/selectors";
import { useStore } from "../state/store";
import { toCss } from "../state/uiSize";
import type { ChatView } from "../state/store";
import { Avatar } from "./Avatar";
import { Tick } from "./Bubble";
import { Icon, PF } from "./Icons";
import { inSentence, previewLine } from "./format";
import { Emo } from "./Emoji";

const SWIPE = 80;
const HOLD_MS = 480;
const SLOP = 8;
const LIMIT = 130;

const Typing = () => <span className="typing">typing<span className="dots"><i /><i /><i /></span></span>;

function SubLine({ c }: { c: ChatView }) {
  const m = last(c), t = <Emo t={previewLine(m)} />;
  if (c.typing) return <Typing />;
  if (c.flag === "seen") return <span className="seen"><Icon n="ghost" c="s14" />Seen {c.seen} ago, no reply</span>;
  if (c.flag === "wait") return <><span className="wait">{c.wait}</span> · {t}</>;
  if (c.flag === "urg") return <><span className="who">Urgent:</span> {t}</>;
  if (c.flag === "new") return <><span className="who">New on {PF[c.pf].name}:</span> {t}</>;
  if (c.flag === "quiet") return <><span className="wait">No answer in 3 days</span> · You: {t}</>;
  if (c.peeked) return <><span className="wait">Peeked, they don't know</span> · {t}</>;
  if (c.streak) return <><span className="who">Streak {c.streak} days</span> · {t}</>;
  const sched = c.msgs.find(x => x.sched);
  if (sched) return <><span className="wait">Scheduled for {inSentence(sched.at)}</span> · You: {t}</>;
  const by = m.me ? "You" : c.group && m.who && !m.notice ? m.who : "";
  return <>{by ? <><span className="who">{by}:</span> </> : null}{t}</>;
}

interface Drag { x0: number; y0: number; dx: number; drag: boolean; pid: number }

export function ChatRow({ c }: { c: ChatView }) {
  const s = useStore();
  const wrap = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const g = useRef<Drag | null>(null);
  const lpT = useRef<number | undefined>(undefined);
  const lpFired = useRef(false);
  const swallow = useRef(false);

  function onPointerDown(e: RPointerEvent<HTMLButtonElement>) {
    g.current = { x0: e.clientX, y0: e.clientY, dx: 0, drag: false, pid: e.pointerId };
    lpFired.current = false;
    lpT.current = window.setTimeout(() => {
      if (g.current?.drag) return;
      lpFired.current = true;
      navigator.vibrate?.(10);
      openSheet("row", c.id);
    }, HOLD_MS);
    const move = (ev: PointerEvent) => {
      const d = g.current, r = row.current, w = wrap.current;
      if (!d || !r || !w) return;
      const dx = ev.clientX - d.x0, dy = ev.clientY - d.y0;
      if (!d.drag && Math.abs(dy) > SLOP) { window.clearTimeout(lpT.current); g.current = null; return; }
      if (!d.drag && Math.abs(dx) > SLOP) { d.drag = true; window.clearTimeout(lpT.current); r.setPointerCapture(d.pid); r.style.transition = "none"; }
      if (!d.drag) return;
      d.dx = dx;
      const off = Math.abs(dx) < LIMIT ? dx : Math.sign(dx) * (LIMIT + (Math.abs(dx) - LIMIT) * 0.25);
      r.style.transform = `translateX(${toCss(off)}px)`;
      w.dataset.dir = dx > 0 ? "r" : "l";
      w.classList.toggle("armed", Math.abs(dx) > SWIPE);
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      window.clearTimeout(lpT.current);
      const d = g.current, r = row.current, w = wrap.current;
      g.current = null;
      if (!d?.drag || !r || !w) return;
      swallow.current = true;
      window.setTimeout(() => { swallow.current = false; }, 60);
      r.style.transition = "";
      r.style.transform = "";
      if (Math.abs(d.dx) > SWIPE) window.setTimeout(() => swipeDone(c.id, d.dx > 0), 260);
      window.setTimeout(() => { delete w.dataset.dir; w.classList.remove("armed"); }, 450);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  }

  function onClick() {
    if (swallow.current) { swallow.current = false; return; }
    if (lpFired.current) { lpFired.current = false; return; }
    openChat(c.id);
  }

  /* A search by hashtag shows each chat's tags, so you see why it was found. */
  const tags = s.q.includes("#") ? s.chatTags[c.id] : undefined;
  const m = last(c);
  const tick = m.me ? <Tick m={m} /> : null;
  const right = c.unread
    ? <span className={cx("badge", c.muted && "muted")}>{c.unread}</span>
    : c.pinned ? <span className="pin"><Icon n="pin" c="s16" /></span> : null;
  return (
    <div className="sw" ref={wrap}>
      <div className="sw-a l"><Icon n="checks" c="s20" />{c.unread ? "Read" : "Unread"}</div>
      <div className="sw-a r">{c.muted ? "Unmute" : "Mute"}<Icon n="mute" c="s20" /></div>
      <button ref={row} className={cx("chat", s.open === c.id && "sel")} onPointerDown={onPointerDown} onClick={onClick}
        onContextMenu={e => { e.preventDefault(); openSheet("row", c.id); }}>
        <Avatar c={c} ring={false} />
        <span className="info">
          <span className="r1"><span className="title"><Emo t={c.name} /></span>
            {c.prio >= 4 ? <span className="prio"><Icon n="star" c="s14" />{c.prio}</span> : null}
            {c.muted ? <span className="mutedic"><Icon n="mute" c="s16" /></span> : null}
            <span className="time">{tick}{c.time}</span></span>
          <span className="r2"><span className="sub">{tags?.length ? <span className="who">{tags.map(t => `#${t}`).join(" ")}</span> : <SubLine c={c} />}</span>{right}</span>
        </span>
      </button>
    </div>
  );
}
