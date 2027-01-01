/* App-wide hooks: the 700 px breakpoint, touch, the pointer light on glass, and Escape. */
import { useEffect, useSyncExternalStore } from "react";
import { escape } from "../state/actions";
import { toCss } from "../state/uiSize";

const WIDE = "(min-width: 700px)";

function subscribeWide(l: () => void): () => void {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", l);
  return () => mq.removeEventListener("change", l);
}

/** True at 700 px and wider (two panes). */
export function useWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches);
}

/** A phone or tablet, used with a finger. */
export const touch = (): boolean => window.matchMedia("(pointer:coarse)").matches;

/** Specular light on liquid glass that follows the pointer. */
export function useGlassLight(): void {
  useEffect(() => {
    let lit: HTMLElement | null = null;
    const onMove = (e: PointerEvent) => {
      const g = (e.target as Element | null)?.closest?.<HTMLElement>(".glass") ?? null;
      if (lit && lit !== g) lit.style.setProperty("--lit", "0");
      if (g) {
        const b = g.getBoundingClientRect();
        g.style.setProperty("--mx", `${toCss(e.clientX - b.left)}px`);
        g.style.setProperty("--my", `${toCss(e.clientY - b.top)}px`);
        g.style.setProperty("--lit", "1");
      }
      lit = g;
    };
    document.addEventListener("pointermove", onMove);
    return () => document.removeEventListener("pointermove", onMove);
  }, []);
}

/** Escape closes the platform column, then the sheet, then the open chat. */
export function useEscape(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") escape(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
