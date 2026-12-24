/* Touch gestures on one message: hold opens the menu at the finger; a swipe to the right starts a reply. */
import { useRef } from "react";
import type { PointerEvent as RPointerEvent } from "react";
import { toCss } from "../state/uiSize";

const HOLD_MS = 480;
const SLOP = 10;
const SWIPE = 56; // past this, letting go replies
const LIMIT = 72; // the bubble follows the finger this far, then resists
const RESIST = 0.2;
const SETTLE_MS = 220;

interface Drag { x0: number; y0: number; dx: number; drag: boolean; pid: number; el: HTMLElement }

export function useMsgGesture(onHold: (x: number, y: number) => void, onReply: () => void) {
  const g = useRef<Drag | null>(null);
  const t = useRef<number | undefined>(undefined);

  function onPointerDown(e: RPointerEvent<HTMLElement>) {
    if (e.pointerType === "mouse") return;
    const el = e.currentTarget;
    g.current = { x0: e.clientX, y0: e.clientY, dx: 0, drag: false, pid: e.pointerId, el };
    t.current = window.setTimeout(() => {
      if (!g.current || g.current.drag) return;
      navigator.vibrate?.(10);
      onHold(g.current.x0, g.current.y0);
    }, HOLD_MS);

    const move = (ev: PointerEvent) => {
      const d = g.current;
      if (!d) return;
      const dx = ev.clientX - d.x0, dy = ev.clientY - d.y0;
      if (!d.drag && (Math.abs(dy) > SLOP || dx < -SLOP)) { end(); return; } // scrolling, or the wrong way
      if (!d.drag && dx > SLOP) {
        d.drag = true;
        window.clearTimeout(t.current);
        d.el.setPointerCapture(d.pid);
        d.el.style.transition = "none";
      }
      if (!d.drag) return;
      const was = d.dx;
      d.dx = Math.max(0, dx);
      const off = d.dx < LIMIT ? d.dx : LIMIT + (d.dx - LIMIT) * RESIST;
      d.el.style.transform = `translateX(${toCss(off)}px)`;
      d.el.style.setProperty("--sw", String(Math.min(1, d.dx / SWIPE)));
      if (was <= SWIPE && d.dx > SWIPE) navigator.vibrate?.(8);
    };
    const end = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", end);
      document.removeEventListener("pointercancel", end);
      window.clearTimeout(t.current);
      const d = g.current;
      g.current = null;
      if (!d?.drag) return;
      d.el.style.transition = "";
      d.el.style.transform = "";
      window.setTimeout(() => d.el.style.removeProperty("--sw"), SETTLE_MS);
      if (d.dx > SWIPE) onReply();
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
  }

  return { onPointerDown };
}
