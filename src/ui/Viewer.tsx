/* Full-screen media viewer. A photo or video opened from a chat shows who sent it and when, the actions for
   that message (reply, react, forward, save, show in chat), arrows to the chat's other photos and videos and
   a strip of them along the bottom. A photo opened from elsewhere (a profile picture) is shown alone.
   Esc or a tap on the dark area closes it; the arrow keys move between items. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Media } from "../core/types";
import { QUICK_REACTS, closeViewer, jumpTo, openForward, openInfo, openViewer, react, startReply } from "../state/msgActions";
import { chatById, cx } from "../state/selectors";
import { useStore } from "../state/store";
import type { MsgView } from "../state/store";
import { clock } from "./Bubble";
import { Emo } from "./Emoji";
import { clock as length } from "./format";
import { Icon } from "./Icons";
import { LEAVE_MS, useLinger, useZoom } from "./motion";
import { VideoPlayer } from "./VideoPlayer";
import "../styles/viewer.css";

const SHOWN = new Set(["image", "video", "gif"]);
const DAY_MS = 86_400_000;

/** "Today at 15:48", "Yesterday at 09:10", "3 Dec at 18:02". */
function when(m: MsgView): string {
  if (!m.ts) return m.at;
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const gap = Math.round((day(Date.now()) - day(m.ts)) / DAY_MS);
  const d = gap === 0 ? "Today" : gap === 1 ? "Yesterday" : new Date(m.ts).toLocaleDateString("en", { day: "numeric", month: "short" });
  return `${d} at ${clock(m)}`;
}

function Big({ m, id }: { m: Media; id: string }) {
  const src = m.src || m.thumb;
  if (!src) return <span className="mm-miss">It didn't load</span>;
  if (m.kind === "video") return <VideoPlayer key={id} cls="vw-vid" src={m.src} poster={m.thumb || undefined} dur={m.dur} autoPlay />;
  if (m.kind === "gif") return <video key={id} className="vw-pic" src={m.src} poster={m.thumb || undefined} autoPlay loop muted playsInline aria-label="GIF" />;
  return <img key={id} className="vw-pic" src={src} alt="Photo" />;
}

export function Viewer() {
  const s = useStore();
  const { shown: v, phase } = useLinger(s.viewer, LEAVE_MS);
  const box = useRef<HTMLDivElement>(null);
  useZoom(box, v?.msgId, phase);
  const close = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [rx, setRx] = useState(false);
  const chat = v?.chatId ? chatById(s, v.chatId) : undefined;
  const items = chat ? chat.msgs.filter(x => x.media && SHOWN.has(x.media.kind) && !x.deleted && !x.sched) : [];
  const at = items.findIndex(x => x.id === v?.msgId);
  const msg = at >= 0 ? items[at] : undefined;
  const open = !!s.viewer;
  const go = (i: number) => {
    const x = items[i];
    if (x?.media && chat) { setRx(false); openViewer(x.media, { chatId: chat.id, msgId: x.id }); }
  };

  useEffect(() => { if (open) close.current?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [v?.msgId]);
  useEffect(() => {
    if (!open || at < 0) return;
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return; // the video's own slider keeps its arrows
      if (e.key === "ArrowLeft") go(at - 1);
      if (e.key === "ArrowRight") go(at + 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  if (!v) return null;
  const layer = document.getElementById("layer") ?? document.body;
  if (!msg || !chat) {
    const src = v.m.src || v.m.thumb;
    return createPortal(
      <div ref={box} inert={!open} className={cx("viewer", phase)} role="dialog" aria-modal="true" aria-label="Photo" onClick={closeViewer}>
        <button ref={close} className="gc glass vw-x" onClick={closeViewer} aria-label="Close photo"><Icon n="close" /></button>
        {src ? <img src={src} alt="Photo" /> : <span className="mm-miss">Photo didn't load</span>}
      </div>,
      layer,
    );
  }

  const who = msg.me ? "You" : msg.who || chat.name;
  const face = msg.me ? s.me.photo : msg.face || chat.photo;
  const mine = new Set((msg.reacts ?? []).filter(r => r.me).map(r => r.k));
  const act = (fn: () => void) => () => { closeViewer(); fn(); };
  const kind = v.m.kind === "image" ? "photo" : "video";
  return createPortal(
    <div ref={box} inert={!open} className={cx("viewer full", phase)} role="dialog" aria-modal="true" aria-label={`${who}'s ${kind}`}>
      <header className="vw-top">
        <span className="av xs">{face ? <img src={face} alt="" /> : [...who][0]}</span>
        <span className="vw-who"><b dir="auto"><Emo t={who} /></b><span>{when(msg)}</span></span>
        <span className="vw-acts">
          <button onClick={act(() => startReply(msg.id))} aria-label="Reply"><Icon n="reply" /></button>
          <button onClick={() => setRx(o => !o)} aria-label="React" aria-expanded={rx}><Icon n="smile" /></button>
          <button onClick={act(() => openForward(chat.id, msg.id))} aria-label="Forward"><Icon n="forward" /></button>
          {v.m.src ? <a href={v.m.src} download target="_blank" rel="noopener noreferrer" aria-label={`Save this ${kind}`}><Icon n="download" /></a> : null}
          <button onClick={act(() => jumpTo(msg.id))} aria-label="Show in chat"><Icon n="chats" /></button>
          <button onClick={act(() => openInfo(chat.id, msg.id))} aria-label="Message info"><Icon n="info" /></button>
          <button ref={close} onClick={closeViewer} aria-label="Close"><Icon n="close" /></button>
        </span>
        {rx ? (
          <div className="vw-rx" role="group" aria-label="React">
            {QUICK_REACTS.map(k => (
              <button key={k} className={mine.has(k) ? "on" : ""} aria-label={mine.has(k) ? `Remove ${k}` : `React ${k}`}
                onClick={() => { react(chat.id, msg.id, k); setRx(false); }}><Emo t={k} /></button>
            ))}
          </div>
        ) : null}
      </header>
      <div className="vw-stage" onClick={e => { if (e.target === e.currentTarget) closeViewer(); }}>
        <button className="vw-nav" disabled={at <= 0} onClick={() => go(at - 1)} aria-label="Previous"><Icon n="back" /></button>
        <Big m={v.m} id={msg.id} />
        <button className="vw-nav next" disabled={at >= items.length - 1} onClick={() => go(at + 1)} aria-label="Next"><Icon n="back" /></button>
      </div>
      {msg.t ? <p className="vw-cap" dir="auto"><Emo t={msg.t} /></p> : null}
      {items.length > 1 ? (
        <div ref={strip} className="vw-strip" role="list" aria-label="Photos and videos in this chat">
          {items.map((x, i) => {
            const md = x.media!;
            const pic = md.thumb || (md.kind === "image" ? md.src : "");
            return (
              <button key={x.id} role="listitem" aria-current={i === at ? "true" : undefined} onClick={() => go(i)}
                aria-label={`${md.kind === "image" ? "Photo" : "Video"} ${i + 1} of ${items.length}`}>
                {pic ? <img src={pic} alt="" loading="lazy" /> : null}
                {md.kind === "image" ? null : <span><Icon n="play" c="s14" />{md.dur ? length(md.dur) : ""}</span>}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>,
    layer,
  );
}
