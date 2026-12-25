/* A panel that shares its place with the phone's keyboard (attach, emoji and stickers). Opened while the keyboard is up
   it is already there as the keyboard slides away, so the message box does not move; a tap on the message field gives
   the place back. A field inside the panel needs the keyboard too: the panel then rises above it. */
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { keyboardNow } from "./keyboardSpace";
import { SheetMotion } from "./sheetMotion";
import type { Stop } from "./sheetMotion";
import { useBack } from "./useBack";

export const USUAL = 320;  // a panel's height before a keyboard was ever seen
const HANDOVER = 450;      // ms the keyboard gets to come up over the panel
const SWAP = 50;           // ms: a panel that opens this soon after another one left takes over its height

let left = { at: 0, when: -SWAP };

interface Options {
  sheet: RefObject<HTMLElement | null>;
  scroller?: RefObject<HTMLElement | null>;
  /** The panel can be pulled up to its full height. */
  grows: boolean;
  /** The height in a pane this tall, when no keyboard is open to take it from. */
  rest: (pane: number) => number;
  /** What stays free above the full height (see SheetMotion). */
  room?: (pane: HTMLElement) => number;
  onStop: (s: Stop) => void;
  /** Measures the panel again when this changes. */
  start?: unknown;
}

export function useKeyboardSheet(o: Options): RefObject<SheetMotion | null> {
  const motion = useRef<SheetMotion>(null), now = useRef(o);
  now.current = o;
  const { sheet, scroller, start } = o;

  useLayoutEffect(() => {
    const el = sheet.current, pane = el?.parentElement;
    if (!el || !pane) return;
    const room = now.current.room;
    const m = new SheetMotion({ pane, sheet: el, scroller: scroller?.current ?? undefined }, s => now.current.onStop(s), room && (() => room(pane)));
    motion.current = m;
    const kb = keyboardNow();
    m.grows = now.current.grows;
    m.rest = Math.round(kb || now.current.rest(pane.offsetHeight));
    m.at = kb || (performance.now() - left.when < SWAP ? left.at : 0);
    m.draw();
    (document.activeElement as HTMLElement | null)?.blur(); // also with the keyboard put away by Back: only a new focus brings it up
    if (!kb) m.go("rest");

    let yielding = 0;
    const onSize = () => {
      if (!m.at) return;
      m.draw();
      if (!yielding || keyboardNow() < m.rest - 4) return;
      if (m.at > m.rest + 1) { m.go("closed"); return; }
      m.at = 0;
      now.current.onStop("closed");
    };
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement;
      if (el.contains(t)) { if (t.matches("input,textarea")) m.go("full"); return; }
      if (t.id !== "msg" || yielding) return;
      yielding = window.setTimeout(() => m.go("closed"), HANDOVER);
      onSize();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); m.go("closed"); } };
    window.addEventListener("resize", onSize);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", esc, true);
    const quiet = m.listen();
    return () => {
      quiet();
      left = { at: m.at, when: performance.now() };
      window.clearTimeout(yielding);
      window.removeEventListener("resize", onSize);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", esc, true);
      pane.style.removeProperty("--space");
    };
  }, [sheet, scroller, start]);
  useEffect(() => { if (motion.current) motion.current.grows = o.grows; }, [o.grows]);

  useBack(() => {
    const m = motion.current;
    if (m && m.at > m.rest + 1) { m.go("rest"); return true; }
    m?.go("closed");
    return false;
  });
  return motion;
}
