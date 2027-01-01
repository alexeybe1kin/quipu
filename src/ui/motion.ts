/* Motion shared by the whole app. Rules: only `transform` and `opacity` move (the GPU does those without redrawing the
   page), nothing waits for an animation before it reacts to a tap, and "reduce motion" in the system settings turns all
   of it off. The CSS side is in styles/motion.css. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { toCss } from "../state/uiSize";
import type { MsgView } from "../state/store";

/** Same lengths as in motion.css. */
export const SLIDE_MS = 260; // a chat over the list
export const LEAVE_MS = 200; // a sheet, menu, toast or photo on its way out
const ENTER_MS = 200;
const GLIDE_MS = 240;
const EASE = "cubic-bezier(.2,.8,.2,1)";
const SLACK = 60; // ms: the first frame of an animation can come late

/** The owner asked the system for less motion. */
export const calm = (): boolean => window.matchMedia("(prefers-reduced-motion:reduce)").matches;

/** Plays keyframes on an element, or nothing at all when motion is off. */
export function play(el: Element | null | undefined, frames: Keyframe[] | PropertyIndexedKeyframes, ms: number, more?: KeyframeAnimationOptions): Animation | null {
  return !el || calm() ? null : el.animate(frames, { duration: ms, easing: EASE, ...more });
}

export type Phase = "" | "in" | "out";

/** Keeps the last value for `ms` after it is gone, so that what showed it can move away. `phase` says what is happening. */
export function useLinger<T>(value: T | null | undefined, ms: number): { shown: T | null; phase: Phase } {
  const on = value != null;
  const [st, setSt] = useState<{ on: boolean; phase: Phase }>({ on, phase: "" });
  const kept = useRef<T | null>(null);
  if (on) kept.current = value;
  const phase: Phase = st.on === on ? st.phase : !ms || calm() ? "" : on ? "in" : "out";
  if (st.on !== on) setSt({ on, phase });
  useEffect(() => {
    if (!phase) return;
    const t = window.setTimeout(() => setSt({ on, phase: "" }), ms + SLACK);
    return () => window.clearTimeout(t);
  }, [on, phase, ms]);
  return { shown: on ? value : phase === "out" ? kept.current : null, phase };
}

/** A new screen comes in from the side it lives on: deeper ones from the right, going back from the left. */
export function useScreenMotion(box: RefObject<HTMLElement | null>, key: string, level: number): void {
  const was = useRef({ key, level });
  useLayoutEffect(() => {
    const from = was.current;
    was.current = { key, level };
    if (from.key === key || !visible(box.current)) return;
    const x = Math.sign(level - from.level) * 28;
    play(box.current, [{ opacity: 0, transform: `translateX(${x}px)` }, { opacity: 1, transform: "none" }], ENTER_MS);
  }, [box, key, level]);
}

/** False for something in a hidden pane (the list under an open chat). */
export const visible = (el: Element | null): boolean => !!el && (el.checkVisibility?.() ?? true);

const bubble = (id: string) => document.getElementById(`m-${id}`);

/** The thread glides up by the height of what arrived instead of jumping, and a new message from someone else grows out
    of its corner (the owner's own do so in chat.css). Call the result after the thread was scrolled to its end. */
export function useThreadGlide(): (thread: HTMLElement, msgs: MsgView[]) => void {
  const was = useRef<{ id: string; dots: number } | null>(null);
  return (thread, msgs) => {
    const last = msgs[msgs.length - 1], from = was.current;
    const dots = thread.querySelector<HTMLElement>(".m.typing")?.offsetHeight ?? 0;
    was.current = last ? { id: last.id, dots } : null;
    if (!from) { thread.querySelectorAll(".m.new").forEach(m => m.getAnimations().forEach(a => a.finish())); return; } // just opened
    const a = bubble(from.id)?.getBoundingClientRect(), b = last && bubble(last.id)?.getBoundingClientRect();
    if (!a || !b) return;
    const shift = toCss(b.bottom - a.bottom) + dots - from.dots;
    if (Math.abs(shift) > 1 && Math.abs(shift) < thread.clientHeight) {
      /* Only the rows in view: moving a long thread as a whole would make the browser draw all of it. */
      const top = thread.getBoundingClientRect().top, rows = [...(thread.firstElementChild?.children ?? [])].reverse();
      for (const row of rows) {
        play(row, [{ transform: `translateY(${shift}px)` }, { transform: "none" }], GLIDE_MS);
        if (row.getBoundingClientRect().bottom < top) break;
      }
    }
    if (last.id !== from.id && !last.me) {
      play(bubble(last.id), [{ opacity: 0, transform: "scale(.8)", transformOrigin: "0 100%" }, { opacity: 1, transform: "none", transformOrigin: "0 100%" }], GLIDE_MS);
    }
  };
}

/** A photo opens out of its place in the chat, and goes back into it on closing: the one in the chat is hidden meanwhile,
    so it is one picture that moves. When its place is not on screen, or it was opened from elsewhere, it just fades. */
export function useZoom(viewer: RefObject<HTMLElement | null>, msgId: string | undefined, phase: Phase): void {
  useLayoutEffect(() => {
    const pic = phase ? viewer.current?.querySelector<HTMLElement>(".vw-pic, .vw-vid, :scope > img") : null;
    if (!pic) return;
    const thumb = msgId ? bubble(msgId)?.querySelector<HTMLElement>(".mm-open img, video") : null;
    const a = thumb?.getBoundingClientRect(), b = pic.getBoundingClientRect();
    const fits = !!a?.width && !!b.width && a.bottom > 0 && a.top < window.innerHeight;
    const away: Keyframe = fits ? {
      transform: `translate(${toCss(a.left + a.width / 2 - b.left - b.width / 2)}px,${toCss(a.top + a.height / 2 - b.top - b.height / 2)}px) scale(${a.width / b.width})`, opacity: 1,
    } : { transform: "scale(.92)", opacity: 0 };
    const here: Keyframe = { transform: "none", opacity: 1 };
    const move = phase === "in" ? play(pic, [away, here], SLIDE_MS) : play(pic, [here, away], LEAVE_MS, { fill: "forwards" });
    if (fits) thumb!.style.visibility = "hidden";
    return () => {
      if (fits) thumb!.style.visibility = "";
      if (phase === "out") move?.cancel();
    };
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps -- the picture at the moment of opening or closing
}
