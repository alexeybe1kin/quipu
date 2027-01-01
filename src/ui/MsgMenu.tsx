/* Message menu at the pointer: quick reactions over a list of actions, one per row. Esc or a tap outside closes it.
 * A press counts only when it began after the menu opened. Android sends its own long-press event (contextmenu) while the
 * finger that opened the menu is still down; it lands on the scrim under the finger and used to close the menu at once. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { createPortal } from "react-dom";
import { QUICK_REACTS, closeMsgMenu, copyText, openForward, openInfo, react, startReply } from "../state/msgActions";
import { saveSticker } from "../state/gifActions";
import { isForeign, toggleTr, trOf, useLang, wantOf } from "../state/lang";
import { mergeFixes } from "../core/fixes";
import { chatById, cx } from "../state/selectors";
import { useStore } from "../state/store";
import { toCss } from "../state/uiSize";
import { withoutLink } from "./ClipView";
import { Icon } from "./Icons";
import { LEAVE_MS, useLinger } from "./motion";
import { Emo } from "./Emoji";

const EDGE = 8;

export function MsgMenu() {
  const s = useStore();
  const lang = useLang();
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false); // a new press began on the menu or the scrim
  const [pos, setPos] = useState<{ left: number; top: number; transformOrigin: string } | null>(null);
  const { shown: mm, phase } = useLinger(s.msgMenu, LEAVE_MS);
  const m = mm ? mergeFixes(chatById(s, mm.chatId)?.msgs ?? []).find(x => x.id === mm.msgId) : undefined; // as shown, so Copy takes the corrected text

  /* Keep the menu inside the window: flip above the pointer when it would run off the bottom. */
  useLayoutEffect(() => {
    const el = box.current;
    if (!mm || !el) { setPos(null); return; }
    pressed.current = false;
    const w = el.offsetWidth, h = el.offsetHeight, x = toCss(mm.x), y = toCss(mm.y);
    const left = Math.min(Math.max(EDGE, x - w / 2), toCss(window.innerWidth) - w - EDGE);
    const top = y + h + EDGE > toCss(window.innerHeight) ? Math.max(EDGE, y - h - EDGE) : y + EDGE;
    setPos({ left, top, transformOrigin: `${x - left}px ${y - top}px` });
  }, [mm]);
  useEffect(() => { if (pos) box.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }); }, [pos]);

  if (!mm || !m) return null;
  const text = m.call ? "" : m.clip && m.t ? withoutLink(m.t, m.clip) : m.t;
  const translated = !!text && (wantOf(m.id) ?? (lang.auto && !m.me && isForeign(text, lang))) && trOf(text)?.s === "ok";
  const mine = new Set((m.reacts ?? []).filter(r => r.me).map(r => r.k));
  const onPress = () => { pressed.current = true; };
  const leftover = (e: MouseEvent) => !pressed.current && e.detail > 0; // detail 0: Enter or Space on a menu button
  const onClickCapture = (e: MouseEvent) => { if (leftover(e)) e.stopPropagation(); };
  /* In the top layer, outside the chat pane, so focusing it never scrolls the pane. */
  return createPortal(
    <div inert={phase === "out"} onPointerDownCapture={onPress} onClickCapture={onClickCapture}>
      <div className="mscrim" onClick={closeMsgMenu} onContextMenu={e => { e.preventDefault(); if (pressed.current) closeMsgMenu(); }} />
      <div ref={box} className={cx("mmenu glass", phase)} role="menu" aria-label="Message"
        style={pos ? pos : { left: -9999, top: 0 }}>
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
            ? <button role="menuitem" onClick={() => { toggleTr(m.id, text, translated); closeMsgMenu(); }}><Icon n="globe" c="s20" />{translated ? "Show original" : "Translate"}</button> : null}
          {m.media?.kind === "sticker" && !m.sched && !m.deleted
            ? <button role="menuitem" onClick={() => void saveSticker(m.id)}><Icon n="star" c="s20" />Save sticker</button> : null}
          {m.sched ? null : <button role="menuitem" onClick={() => openInfo(mm.chatId, m.id)}><Icon n="info" c="s20" />Info</button>}
        </div>
      </div>
    </div>,
    document.getElementById("layer") ?? document.body,
  );
}
