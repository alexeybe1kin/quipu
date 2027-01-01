/* One message: bubble with sender name, reply quote, media, text, link card, time line and reactions.
 * Right-click or long-press opens the message menu; the mouse gets an action button; double-click or a swipe replies. */
import { VoiceText } from "./VoiceText";
import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import "../styles/bubbles.css";
import { openSheet } from "../state/actions";
import { LANGS, detect, isForeign, requestTr, trOf, useLang, wantOf } from "../state/lang";
import { openMsgMenu, startReply } from "../state/msgActions";
import { cx } from "../state/selectors";
import type { ChatView, MsgView } from "../state/store";
import { Corrected, LinkCard, PollCard, Reactions, ReplyQuote, Tagged } from "./BubbleParts";
import { CallCard } from "./CallCard";
import { ClipSource, ClipView, withoutLink } from "./ClipView";
import { nameColor } from "./format";
import { openContact, openDmWith } from "../state/contactActions";
import { Icon, Logo } from "./Icons";
import { MediaView } from "./MediaView";
import { useMsgGesture } from "./msgGesture";
import { onlyEmoji } from "./Emoji";

const OVERLAY_KINDS = new Set(["image", "video", "gif"]); // a sticker keeps its time in a pill under it, never over the drawing

/** The time inside a bubble is always the clock time ("18:19"); the day is on the day line above. A scheduled
    message keeps its due label ("Tomorrow 09:00"). */
export function clock(m: { ts?: number; at: string; sched?: boolean }): string {
  if (m.sched || !m.ts) return m.at;
  const d = new Date(m.ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export interface BubbleProps { c: ChatView; m: MsgView; showName: boolean; tail: boolean }

export function Bubble({ c, m, showName, tail }: BubbleProps) {
  const canAct = !m.sched && !m.deleted;
  const menu = (x: number, y: number) => openMsgMenu(c.id, m.id, x, y);
  const hold = useMsgGesture(menu, () => startReply(m.id));
  const md = m.media;
  const kept = !m.deleted || !!(m.t || m.media || m.poll); // a deleted message whose content Quipu saw first
  const sticker = md?.kind === "sticker";
  const visual = !!md && (md.kind === "image" || md.kind === "video" || md.kind === "gif");
  const text = m.clip && m.t ? withoutLink(m.t, m.clip) : m.t; // the raw link becomes a source line or a Watch button
  const sentVideo = md?.kind === "video";
  const overlay = !!md && OVERLAY_KINDS.has(md.kind) && !text && !m.preview;
  const src = m.clip && sentVideo ? <ClipSource url={m.clip} /> : null; // drawn on the video's corner
  // An edited message keeps its earlier texts: "‹ 2 / 2 ›" under it steps through them, the newest shown first.
  const versions = m.was?.length ? [...m.was, text] : null;
  const [ver, setVer] = useState<number | null>(null); // null = the newest
  const at = versions ? Math.min(ver ?? versions.length - 1, versions.length - 1) : 0;
  const newest = !versions || at === versions.length - 1;
  const shown = versions ? versions[at] : text;
  // Words a starred message corrected are marked in the newest text and in the one just before it.
  const marks = !versions || !m.fixes ? undefined : newest ? m.fixes.map(f => f.now) : at === versions.length - 2 ? m.fixes.map(f => f.was) : undefined;
  const [revealed, setRevealed] = useState(false); // a deleted message Quipu still has, opened by "Show"
  const closed = m.deleted && !(kept && revealed);
  const [clipOn, setClipOn] = useState(false); // the video player replaces the picture and link card
  // Translation: asked for in the message menu, or automatic for a language the owner does not read.
  const lang = useLang();
  const canTr = !!shown && !m.call && !closed && !m.sched;
  const foreign = canTr && !m.me && isForeign(shown, lang);
  const asked = wantOf(m.id);
  const showing = canTr && (asked ?? (lang.auto && foreign));
  const tr = canTr ? trOf(shown) : undefined;
  const out = showing && tr?.s === "ok" ? tr : null;
  const waiting = showing && tr?.s === "busy";
  useEffect(() => { if (showing && shown) requestTr(shown, false); }, [showing, shown, lang.to]);
  const fromName = out ? LANGS.find(l => l.code === (out.from || detect(shown)))?.name : undefined;

  const tick = m.sched ? <Icon n="clock" c="s16" /> : m.me ? <Tick m={m} /> : null;
  // The version switcher and "Hide" ride with the time, so a short message stays one line.
  const steps = versions ? (
    <span className="vers" role="group" aria-label="Versions of this message" onDoubleClick={e => e.stopPropagation()}>
      <button type="button" disabled={at === 0} aria-label="Earlier version" onClick={e => { e.stopPropagation(); setVer(at - 1); }}><Icon n="chev" c="s14" /></button>
      <span aria-live="polite">{at + 1} / {versions.length}</span>
      <button type="button" className="next" disabled={newest} aria-label="Later version" onClick={e => { e.stopPropagation(); setVer(at + 1); }}><Icon n="chev" c="s14" /></button>
    </span>
  ) : null;
  const hide = m.deleted ? (
    <>
      <span className="gone-in"><Icon n="ban" c="s14" />Deleted</span>
      <button type="button" className="del-show" onClick={e => { e.stopPropagation(); setRevealed(false); }}>Hide</button>
    </>
  ) : null;
  const show = kept ? <button type="button" className="del-show" onClick={e => { e.stopPropagation(); setRevealed(true); }}>Show</button> : null;
  const meta = (cls?: string) => (
    <span className={cx("meta", cls)} dir="ltr">
      {cls ? null : closed ? show : m.deleted ? hide : <>{waiting ? <span role="status">Translating…</span> : null}{steps}</>}
      {c.pfs && m.pf ? <Logo pf={m.pf} cls="pfm" /> : null}
      {m.edited && !m.deleted && !versions ? <span className="ed">edited</span> : null}{clock(m)}{tick}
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
  if (closed) {
    body = (
      <div className="tx del">
        <Icon n="ban" c="s16" />This message was deleted
        {meta()}
      </div>
    );
  }
  else if (m.call) body = <CallCard c={c} m={m} meta={meta()} />;
  else {
    const textLast = !!shown && !m.preview && !m.clip;
    body = (
      <>
        {m.deleted && overlay ? (
          <div className="gone"><Icon n="ban" c="s14" />{m.me ? "You deleted this" : "Deleted"}
            <button type="button" onClick={e => { e.stopPropagation(); setRevealed(false); }}>Hide</button></div>
        ) : null}
        {m.fwd ? <div className="fwd"><Icon n="forward" c="s14" />Forwarded</div> : null}
        {m.reply ? <ReplyQuote c={c} m={m} /> : null}
        {md && !clipOn ? <MediaView m={md} me={m.me} from={{ chatId: c.id, msgId: m.id }} canRead={canAct} words={m.words} over={<>{src}{overlay ? meta("over") : null}</>} /> : null}
        {md && (md.kind === "voice" || md.kind === "audio") && canAct ? <VoiceText chatId={c.id} msgId={m.id} /> : null}
        {out ? <div className="fwd"><Icon n="globe" c="s14" />{fromName ? `Translated from ${fromName}` : "Translated"}</div> : null}
        {shown ? <div className={cx("tx", onlyEmoji(shown) && "big", !newest && "old")} dir="auto">{marks && !out && !m.tags?.length ? <Corrected t={shown} at={marks} old={!newest} /> : <Tagged t={out ? out.text : shown} tags={newest && !out ? m.tags : undefined} />}{textLast ? meta() : null}</div>
          : versions ? <div className="tx old">(no text)</div> : null}
        {m.preview && !clipOn ? <LinkCard p={m.preview} /> : null}
        {m.clip && !sentVideo && canAct ? <ClipView url={m.clip} onOpen={setClipOn} /> : null}
        {m.poll ? <PollCard chatId={c.id} m={m} /> : null}
        {!overlay && !textLast ? <div className="mrow">{meta()}</div> : null}
      </>
    );
  }

  return (
    <div className={cx("mw", m.me && "me", c.group && !m.me && "from")}>
      {c.group && !m.me ? <Face m={m} show={showName} /> : null}
      <div id={`m-${m.id}`}
        className={cx("m", m.me && "me", tail && !sticker && "last", m.sched && "sched", m.fresh && "new",
          visual && !clipOn && !closed && "vis", m.deleted && !closed && "undel", sticker && !closed && "stk", md && !visual && !sticker && !closed && "att", m.deleted && "del")}
        onClick={m.sched ? () => openSheet("sched", c.id) : undefined}
        onDoubleClick={canAct ? () => startReply(m.id) : undefined}
        onContextMenu={onContextMenu} {...(canAct ? hold : {})}>
        {showName && m.who ? (m.uid
          ? <button type="button" className="mn" style={{ color: nameColor(m.who) }} dir="auto" onClick={e => { e.stopPropagation(); openDmWith(m.uid!, m.who!); }}>{m.who}</button>
          : <div className="mn" style={{ color: nameColor(m.who) }}>{m.who}</div>) : null}
        {body}
        {canAct ? <><span className="swp" aria-hidden="true"><Icon n="reply" c="s18" /></span><button className="mact" onClick={onActions} aria-label="Message actions"><Icon n="more" c="s18" /></button></> : null}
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

