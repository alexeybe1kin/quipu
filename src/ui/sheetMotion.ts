/* Moves a panel under the message box (attach, emoji and stickers). One number says it all: `at`, how far the panel has come up from the bottom of the window.
   0 is closed, `rest` is the keyboard's place, `full` covers the chat, and past `full` the photos scroll. One finger
   can go through all of it without letting go, which is why the panel scrolls its photos itself.
   With `room`, `full` leaves that much of the chat free: the message box rides on top of the panel and stays in view, and
   the panel gets its visible height in --h. */
import { keyboardNow } from "./keyboardSpace";

const SLOP = 6;          // px a finger may move and still be a tap
const FLICK = 0.45;      // px per ms that counts as throwing the panel
const COAST = 325;       // ms: how slowly a thrown list comes to rest
const SAMPLE = 90;       // ms of movement that decide the speed
export const OPEN_MS = 250;

export type Stop = "closed" | "rest" | "full";
interface Parts { pane: HTMLElement; sheet: HTMLElement; scroller?: HTMLElement }

const calm = () => window.matchMedia("(prefers-reduced-motion:reduce)").matches;
const between = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

export class SheetMotion {
  at = 0;
  rest = 0;
  /** The panel may open to the full height (there are photos to show). */
  grows = false;
  private frame = 0;

  constructor(private el: Parts, private onStop: (s: Stop) => void, private room?: () => number) {}

  /** The pane as tall as it is without the keyboard (less the room that stays free). */
  get full() { return Math.max(this.rest, this.el.pane.offsetHeight + keyboardNow() - (this.room?.() ?? 0)); }
  private get end() {
    const s = this.el.scroller;
    return this.grows ? this.full + (s ? Math.max(0, s.scrollHeight - s.clientHeight) : 0) : this.rest;
  }

  draw() {
    const { pane, sheet, scroller } = this.el;
    const kb = keyboardNow(), full = this.full;
    const p = full > this.rest ? between((this.at - this.rest) / (full - this.rest), 0, 1) : 0;
    sheet.style.transform = `translateY(${pane.offsetHeight - Math.max(0, Math.min(this.at, full) - kb)}px)`;
    sheet.style.setProperty("--p", p.toFixed(4));
    sheet.dataset.full = String(p === 1);
    pane.style.setProperty("--space", `${Math.round(Math.max(0, Math.min(this.at, this.room ? full : this.rest) - kb))}px`);
    if (this.room) sheet.style.setProperty("--h", `${this.at > this.rest ? Math.max(0, Math.min(this.at, full) - kb) : this.rest}px`);
    if (!scroller) return;
    const top = Math.max(0, this.at - full);
    if (Math.abs(scroller.scrollTop - top) >= 1) scroller.scrollTop = top;
  }

  stop() { cancelAnimationFrame(this.frame); this.frame = 0; }

  private run(to: number, ease: (ms: number) => number, done: () => void) {
    this.stop();
    const from = this.at, t0 = performance.now();
    const step = (now: number) => {
      let k = calm() ? 1 : ease(Math.max(0, now - t0));
      if (Math.abs(to - from) * (1 - k) < 1) k = 1; // as good as there: from now on a touch is a tap again
      this.at = from + (to - from) * k;
      this.draw();
      if (k < 1) this.frame = requestAnimationFrame(step); else { this.frame = 0; done(); }
    };
    step(t0);
  }

  go(s: Stop, ms = OPEN_MS) {
    const to = s === "closed" ? Math.min(this.at, keyboardNow()) : s === "rest" ? this.rest : this.full;
    this.run(to, t => (t >= ms ? 1 : 1 - (1 - t / ms) ** 3), () => this.onStop(s));
  }

  /** The finger let go at this speed (px per ms, up is positive). */
  private release(v: number) {
    const full = this.full, aim = this.at + v * COAST;
    if (this.grows && this.at > full - 1 && aim > full || this.grows && v > FLICK && this.at > this.rest && aim > full) {
      const to = Math.min(aim, this.end);
      this.run(to, t => (t > COAST * 5 ? 1 : 1 - Math.exp(-t / COAST)), () => this.onStop("full"));
      return;
    }
    if (this.at > full) { this.go("full"); return; } // thrown down from among the photos: stop at their top
    const stops: [Stop, number][] = [["closed", 0], ["rest", this.rest], ...(this.grows ? [["full", full] as [Stop, number]] : [])];
    const near = stops.reduce((a, b) => (Math.abs(b[1] - this.at) < Math.abs(a[1] - this.at) ? b : a));
    const next = v > FLICK ? stops.find(s => s[1] > this.at) : v < -FLICK ? [...stops].reverse().find(s => s[1] < this.at) : undefined;
    this.go((next ?? near)[0]);
  }

  /** Follows a finger on the panel. Returns the cleanup. */
  listen(): () => void {
    const { sheet, scroller } = this.el;
    let y0 = 0, at0 = 0, moving = false, held = false;
    let path: [number, number][] = [];
    const y = (e: TouchEvent) => (e.touches[0].clientY / sheet.getBoundingClientRect().width) * sheet.offsetWidth; // screen to style px
    const down = (e: TouchEvent) => {
      held = e.touches.length === 1 && !(e.target as Element).closest("[data-own-scroll]");
      if (!held) return;
      moving = !!this.frame; // catching it in flight is not a tap
      this.stop();
      y0 = y(e); at0 = this.at; path = [[e.timeStamp, y0]];
    };
    const move = (e: TouchEvent) => {
      if (!held) return;
      const now = y(e);
      if (!moving && Math.abs(now - y0) < SLOP) return;
      if (!moving) { moving = true; y0 = now; }
      if (e.cancelable) e.preventDefault();
      path = [...path.filter(p => e.timeStamp - p[0] < SAMPLE), [e.timeStamp, now]];
      this.at = between(at0 + y0 - now, 0, this.end);
      this.draw();
    };
    const up = (e: TouchEvent) => {
      if (!held || !moving) { held = false; return; }
      held = false;
      if (e.cancelable) e.preventDefault(); // no click at the end of a drag
      const recent = path.filter(p => e.timeStamp - p[0] < SAMPLE), a = recent[0], b = recent[recent.length - 1];
      this.release(a && b && b[0] > a[0] ? (a[1] - b[1]) / (b[0] - a[0]) : 0);
    };
    const wheel = () => { if (!this.frame && !held && this.at >= this.full) this.at = this.full + (scroller?.scrollTop ?? 0); }; // a mouse
    sheet.addEventListener("touchstart", down, { passive: true });
    sheet.addEventListener("touchmove", move, { passive: false });
    sheet.addEventListener("touchend", up);
    sheet.addEventListener("touchcancel", up);
    scroller?.addEventListener("scroll", wheel, { passive: true });
    return () => {
      this.stop();
      sheet.removeEventListener("touchstart", down);
      sheet.removeEventListener("touchmove", move);
      sheet.removeEventListener("touchend", up);
      sheet.removeEventListener("touchcancel", up);
      scroller?.removeEventListener("scroll", wheel);
    };
  }
}
