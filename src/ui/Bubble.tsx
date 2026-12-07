/* One message: bubble with sender name, reply quote, media, text, link card, time line and reactions.
 * Right-click, long-press or the action button opens the message menu; double-click replies. */
import { useRef, useState } from "react";
import type { MouseEvent, PointerEvent as RPointerEvent } from "react";
import "../styles/bubbles.css";
import { openSheet } from "../state/actions";
import { openMsgMenu, startReply } from "../state/msgActions";
import { cx } from "../state/selectors";
import type { ChatView, MsgView } from "../state/store";
import { LinkCard, PollCard, Reactions, ReplyQuote, Tagged } from "./BubbleParts";
import { ClipSource, ClipView, withoutLink } from "./ClipView";
import { nameColor } from "./format";
import { openContact, openDmWith } from "../state/contactActions";
import { Emo } from "./Emoji";
import { Icon, Logo } from "./Icons";
import { MediaView } from "./MediaView";
import { onlyEmoji } from "./Emoji";

const HOLD_MS = 480;
const SLOP = 10;
const OVERLAY_KINDS = new Set(["image", "video", "gif"]); // a sticker keeps its time in a pill under it, never over the drawing

/** The time inside a bubble is always the clock time ("18:19"); the day is on the day line above. A scheduled
    message keeps its due label ("Tomorrow 09:00"). */
export function clock(m: { ts?: number; at: string; sched?: boolean }): string {
  if (m.sched || !m.ts) return m.at;
  const d = new Date(m.ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Long-press on touch opens the menu at the finger. */
function useHold(fn: (x: number, y: number) => void) {
  const t = useRef<number | undefined>(undefined);
  const at = useRef({ x: 0, y: 0 });
  const clear = () => window.clearTimeout(t.current);
  return {
    onPointerDown(e: RPointerEvent) {
      if (e.pointerType === "mouse") return;
      at.current = { x: e.clientX, y: e.clientY };
      t.current = window.setTimeout(() => { navigator.vibrate?.(10); fn(at.current.x, at.current.y); }, HOLD_MS);
    },
    onPointerMove(e: RPointerEvent) {
      if (Math.abs(e.clientX - at.current.x) > SLOP || Math.abs(e.clientY - at.current.y) > SLOP) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
  };
}

export interface BubbleProps { c: ChatView; m: MsgView; showName: boolean; tail: boolean }

export function Bubble({ c, m, showName, tail }: BubbleProps) {
  const canAct = !m.sched && !m.deleted;
  const menu = (x: number, y: number) => openMsgMenu(c.id, m.id, x, y);
  const hold = useHold(menu);
  const md = m.media;
  const kept = !m.deleted || !!(m.t || m.media || m.poll); // a deleted message whose content Quipu saw first
  const sticker = md?.kind === "sticker";
  const visual = !!md && (md.kind === "image" || md.kind === "video" || md.kind === "gif");
  const text = m.clip && m.t ? withoutLink(m.t, m.clip) : m.t; // the raw link becomes a source line or a Watch button
  const sentVideo = md?.kind === "video";
  const overlay = !!md && OVERLAY_KINDS.has(md.kind) && !text && !m.preview;
  const src = m.clip && sentVideo ? <ClipSource url={m.clip} /> : null; // drawn on the video's corner
  const [wasOpen, setWasOpen] = useState(false); // the earlier texts of an edited message, behind its "Edited" mark
  const hasWas = !!m.was?.length;
  const [clipOn, setClipOn] = useState(false); // the video player replaces the picture and link card

  const tick = m.sched ? <Icon n="clock" c="s16" /> : m.me ? <Tick m={m} /> : null;
  const meta = (cls?: string) => (
    <span className={cx("meta", cls)} dir="ltr">
      {c.pfs && m.pf ? <Logo pf={m.pf} cls="pfm" /> : null}
      {!m.edited || m.deleted ? null : hasWas
        ? <button type="button" className="ed" aria-expanded={wasOpen} aria-label={wasOpen ? "Edited. Hide what it said before" : "Edited. See what it said before"}
            onClick={e => { e.stopPropagation(); setWasOpen(o => !o); }}><Icon n="pencil" c="s14" />Edited</button>
        : <span className="ed"><Icon n="pencil" c="s14" />Edited</span>}{clock(m)}{tick}
    </span>
  );

  function onContextMenu(e: MouseEvent) {
    if (!canAct) return;
    e.preventDefault();
    menu(e.clientX, e.clientY);
  }
  function onActions(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    menu(r.left + r.width / 2, r.bottom);
  }

  let body;
  if (m.deleted && !kept) body = <div className="tx del" dir="auto">This message was deleted{meta()}</div>;
  else {
    const textLast = !!text && !m.preview && !m.clip;
    body = (
      <>
        {m.deleted ? <div className="gone" title="Only you still see it"><Icon n="ban" c="s14" />{m.me ? "You deleted this" : "Deleted"}</div> : null}
        {m.fwd ? <div className="fwd"><Icon n="forward" c="s14" />Forwarded</div> : null}
        {m.reply ? <ReplyQuote c={c} m={m} /> : null}
        {md && !clipOn ? <MediaView m={md} me={m.me} from={{ chatId: c.id, msgId: m.id }} over={<>{src}{overlay ? meta("over") : null}</>} /> : null}
        {text ? <div className={onlyEmoji(text) ? "tx big" : "tx"} dir="auto"><Tagged t={text} tags={m.tags} />{textLast ? meta() : null}</div> : null}
        {m.preview && !clipOn ? <LinkCard p={m.preview} /> : null}
        {m.clip && !sentVideo && canAct ? <ClipView url={m.clip} onOpen={setClipOn} /> : null}
        {m.poll ? <PollCard chatId={c.id} m={m} /> : null}
        {m.was?.length && (wasOpen || m.deleted) ? <Earlier was={m.was} /> : null}
        {!overlay && !textLast ? <div className="mrow">{meta()}</div> : null}
      </>
    );
  }

  return (
    <div className={cx("mw", m.me && "me", c.group && !m.me && "from")}>
      {c.group && !m.me ? <Face m={m} show={showName} /> : null}
      <div id={`m-${m.id}`}
        className={cx("m", m.me && "me", tail && !sticker && "last", m.sched && "sched", m.fresh && "new",
          visual && !clipOn && "vis", sticker && "stk", md && !visual && !sticker && "att", m.deleted && "del")}
        onClick={m.sched ? () => openSheet("sched", c.id) : undefined}
        onDoubleClick={canAct ? () => startReply(m.id) : undefined}
        onContextMenu={onContextMenu} {...(canAct ? hold : {})}>
        {showName && m.who ? (m.uid
          ? <button type="button" className="mn" style={{ color: nameColor(m.who) }} dir="auto" onClick={e => { e.stopPropagation(); openDmWith(m.uid!, m.who!); }}>{m.who}</button>
          : <div className="mn" style={{ color: nameColor(m.who) }}>{m.who}</div>) : null}
        {body}
        {canAct ? <button className="mact" onClick={onActions} aria-label="Message actions"><Icon n="more" c="s18" /></button> : null}
      </div>
      {m.deleted ? null : <Reactions chatId={c.id} m={m} />}
    </div>
  );
}

/** WhatsApp's ticks: one grey = sent, two grey = delivered, two blue = read; a red mark when it failed. */
export function Tick({ m }: { m: MsgView }) {
  if (m.tick === "failed" && !m.read) return <span className="tk fail" title="Not sent"><Icon n="alert" c="s16" /></span>;
  const two = m.read || m.tick === "delivered";
  const label = m.read ? "Read" : two ? "Delivered" : "Sent";
  return <span className={m.read ? "tk read" : "tk"} title={label} aria-label={label}><Icon n={two ? "checks" : "check"} c="s16" /></span>;
}

/** What an edited message said before: the first version always shows; more versions open on tap. */
function Earlier({ was }: { was: string[] }) {
  return (
    <div className="was" onClick={e => e.stopPropagation()}>
      <div className="was-l">{was.length === 1 ? "Before the edit" : `Before the edits · ${was.length} versions`}</div>
      {was.map((w, i) => <div key={i} className="was-t" dir="auto">{w ? <Emo t={w} /> : "(no text)"}</div>)}
    </div>
  );
}

/** In groups, the sender's photo beside the first message of their run; tap it for their contact card. */
function Face({ m, show }: { m: MsgView; show: boolean }) {
  const [broken, setBroken] = useState(false);
  if (!show || !m.uid) return <span className="mface" aria-hidden="true" />;
  const who = m.who ?? "";
  return (
    <button type="button" className="mface" aria-label={`${who}: contact`} onClick={e => { e.stopPropagation(); openContact(m.uid!); }}>
      {m.face && !broken ? <img src={m.face} alt="" loading="lazy" onError={() => setBroken(true)} /> : <span style={{ background: nameColor(who) }}>{who[0]}</span>}
    </button>
  );
}

