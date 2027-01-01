/* How much of the window the on-screen keyboard takes. The page is not told directly: the window gets shorter while its
   width stays the same (MainActivity.keepAboveKeyboard does that in the app, interactive-widget in a browser). The last height is kept, so the
   panels under the message box open at the keyboard's height even when the keyboard is closed. */
import { toCss } from "../state/uiSize";

const KEY = "quipu.keyboard";
const LEAST = 120; // less than this is a browser bar, not a keyboard

let width = window.innerWidth, tallest = window.innerHeight;
let last = 0;
try { last = Number(localStorage.getItem(KEY)) || 0; } catch { /* private window */ }

window.addEventListener("resize", () => {
  if (window.innerWidth !== width) { width = window.innerWidth; tallest = window.innerHeight; return; } // turned
  tallest = Math.max(tallest, window.innerHeight);
  if (keyboardNow() > LEAST && document.activeElement?.matches("input,textarea")) {
    last = tallest - window.innerHeight;
    try { localStorage.setItem(KEY, String(last)); } catch { /* kept for this visit */ }
  }
});

/** The keyboard's height now, in style pixels; 0 when it is closed. */
export function keyboardNow(): number {
  const h = tallest - window.innerHeight;
  return window.innerWidth === width && h > 0 ? toCss(h) : 0;
}

/** The height it had when it was last open; 0 when it was never seen. */
export const keyboardHeight = (): number => toCss(last);
