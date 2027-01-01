/* Message menu at the pointer: quick reactions over a row of icon actions. Esc or a tap outside closes it. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QUICK_REACTS, closeMsgMenu, copyText, openForward, openInfo, react, startReply } from "../state/msgActions";
import { saveSticker } from "../state/gifActions";
import { isForeign, toggleTr, trOf, useLang, wantOf } from "../state/lang";
import { chatById } from "../state/selectors";
import { useStore } from "../state/store";
import { withoutLink } from "./ClipView";
import { Icon } from "./Icons";
import { Emo } from "./Emoji";

const EDGE = 8;

export function MsgMenu() {
  const s = useStore();
  const lang = useLang();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const mm = s.msgMenu;
  const m = mm ? chatById(s, mm.chatId)?.msgs.find(x => x.id === mm.msgId) : undefined;

  /* Keep the menu inside the window: flip above the pointer when it would run off the bottom. */
  useLayoutEffect(() => {
    const el = box.current;
    if (!mm || !el) { setPos(null); return; }
    const w = el.offsetWidth, h = el.offsetHeight;
    const left = Math.min(Math.max(EDGE, mm.x - w / 2), window.innerWidth - w - EDGE);
    const top = mm.y + h + EDGE > window.innerHeight ? Math.max(EDGE, mm.y - h - EDGE) : mm.y + EDGE;
    setPos({ left, top });
  }, [mm]);
  useEffect(() => { if (pos) box.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }); }, [pos]);

  if (!mm || !m) return null;
  const text = m.call ? "" : m.clip && m.t ? withoutLink(m.t, m.clip) : m.t;
  const translated = !!text && (wantOf(m.id) ?? (lang.auto && !m.me && isForeign(text, lang))) && trOf(text)?.s === "ok";
  const mine = new Set((m.reacts ?? []).filter(r => r.me).map(r => r.k));
  /* In the top layer, outside the chat pane, so focusing it never scrolls the pane. */
  return createPortal(
    <>
      <div className="mscrim" onClick={closeMsgMenu} onContextMenu={e => { e.preventDefault(); closeMsgMenu(); }} />
      <div ref={box} className="mmenu glass" role="menu" aria-label="Message"
        style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}>
        <div className="mm-rx" role="group" aria-label="React">
          {QUICK_REACTS.map(k => (
            <button key={k} role="menuitem" className={mine.has(k) ? "on" : ""} aria-label={mine.has(k) ? `Remove ${k}` : `React ${k}`}
              onClick={() => react(mm.chatId, m.id, k)}><Emo t={k} /></button>
          ))}
        </div>
        <div className="mm-acts">
          <button role="menuitem" onClick={() => startReply(m.id)}><Icon n="reply" c="s20" />Reply</button>
          {m.t && !m.call ? <button role="menuitem" onClick={() => copyText(m.t)}><Icon n="copy" c="s20" />Copy</button> : null}
          {m.sched || m.deleted || m.poll || m.notice || m.call ? null
            : <button role="menuitem" onClick={() => openForward(mm.chatId, m.id)}><Icon n="forward" c="s20" />Forward</button>}
          {text && !m.sched && !m.deleted
            ? <button role="menuitem" onClick={() => { toggleTr(m.id, text, translated); closeMsgMenu(); }}><Icon n="globe" c="s20" />{translated ? "Original" : "Translate"}</button> : null}
          {m.media?.kind === "sticker" && !m.sched && !m.deleted
            ? <button role="menuitem" onClick={() => void saveSticker(m.id)}><Icon n="star" c="s20" />Save</button> : null}
          {m.sched ? null : <button role="menuitem" onClick={() => openInfo(mm.chatId, m.id)}><Icon n="info" c="s20" />Info</button>}
        </div>
      </div>
    </>,
    document.getElementById("layer") ?? document.body,
  );
}
