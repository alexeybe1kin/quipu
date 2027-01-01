/* The round button beside the message box. With something to send it sends. Empty: a tap dictates, and holding it
   records a voice message (let go = send, slide left = cancel, slide up = lock). */
import { useEffect, useRef } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { Dictation } from "../state/dictate";
import { discardRec, interruptRec, lockRec, recPhase, releaseRec, startRec } from "../state/recorder";
import type { RecPhase } from "../state/recorder";
import { cx } from "../state/selectors";
import type { ChatView } from "../state/store";
import { toCss } from "../state/uiSize";
import { Icon } from "./Icons";

const HOLD_MS = 200;
const CANCEL_PX = 110;
const LOCK_PX = 80;

interface Props { c: ChatView; ready: boolean; checking: boolean; dict: Dictation; rec: RecPhase; onTap: () => void; onHold: () => void }

export function MicButton({ c, ready, checking, dict, rec, onTap, onHold }: Props) {
  const el = useRef<HTMLButtonElement>(null);
  const from = useRef({ x: 0, y: 0 });
  const timer = useRef(0);
  const held = useRef(false); // this press recorded, so the click that ends it does nothing
  const holding = rec === "hold", sending = rec === "sending";
  const canRecord = !ready && !checking && dict === "idle" && !sending;

  /** How far the finger went, for the button, the lock and "Slide to cancel" (styles/record.css). */
  function slide(dx: number, dy: number) {
    const row = el.current?.parentElement;
    row?.style.setProperty("--dx", `${dx}px`);
    row?.style.setProperty("--dy", `${dy}px`);
    row?.style.setProperty("--gone", String(Math.min(1, -dx / CANCEL_PX)));
  }
  useEffect(() => { slide(0, 0); }, [holding]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const begin = () => { held.current = true; onHold(); void startRec(c); };
  function down(e: PointerEvent<HTMLButtonElement>) {
    held.current = false;
    if (e.button !== 0 || !canRecord) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = { x: e.clientX, y: e.clientY };
    timer.current = window.setTimeout(begin, HOLD_MS);
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    if (!held.current || recPhase() !== "hold") return;
    const dx = Math.min(0, toCss(e.clientX - from.current.x)), dy = Math.min(0, toCss(e.clientY - from.current.y));
    const left = dx < dy; // one direction at a time, the one that went further
    if (left && -dx >= CANCEL_PX) discardRec(true);
    else if (!left && -dy >= LOCK_PX) lockRec();
    else slide(left ? dx : 0, left ? 0 : dy);
  }
  const up = () => { window.clearTimeout(timer.current); if (held.current) releaseRec(); };
  const lost = () => { window.clearTimeout(timer.current); if (held.current) interruptRec(); };
  /** Without a pointer: holding Space starts a locked recording. */
  function key(e: KeyboardEvent) {
    if (e.key !== " " || !e.repeat || !canRecord || held.current) return;
    e.preventDefault();
    begin();
    lockRec();
  }

  const busy = checking || dict === "work" || (sending && !ready);
  const label = checking ? "Checking your message" : dict === "rec" ? "Finish dictation" : dict === "work" ? "Writing it down"
    : ready ? "Send" : sending ? "Sending your voice message" : "Tap to dictate, hold to record a voice message";
  return (
    <button ref={el} className={cx("mic", ready && dict !== "rec" && "has", checking && "checking", dict === "rec" && "rec", (dict === "work" || (sending && !ready)) && "work", holding && "hold")}
      onClick={() => { if (held.current) held.current = false; else onTap(); }} disabled={busy} aria-busy={busy} aria-label={label} title={canRecord ? label : undefined}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={lost} onKeyDown={key} onContextMenu={e => e.preventDefault()}>
      <Icon n="mic" c="ic-mic" /><Icon n="send" c="ic-send" /></button>
  );
}
