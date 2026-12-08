/* "Typing…" shown to the other person: live while you really write (only when you appear online), a show
   you start by hand, and the show that plays before a scheduled message. The server does the showing. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { TypingAsk } from "../core/types";
import { toast } from "./actions";
import { reason } from "./groupActions";
import { getState } from "./store";

/* ---------- Live: you are writing ---------- */
const RESEND_MS = 8000; // platforms drop "typing" by themselves, so it is said again while you keep writing
const IDLE_MS = 6000;   // no key for this long reads as "stopped"
let liveChat: string | null = null, lastOn = 0, idle = 0;

const tell = (chat: string, on: boolean) => void getBackend().then(b => b.typing(chat, on)).catch(() => undefined);

/** You stopped writing (left the chat, cleared the field, sent the message). */
export function stopLive(): void {
  window.clearTimeout(idle);
  if (liveChat) tell(liveChat, false);
  liveChat = null; lastOn = 0;
}

/** A key was pressed in the message field. */
export function noteTyping(chat: string, text: string): void {
  if (!text || getState().modes.offline) { stopLive(); return; }
  if (liveChat && liveChat !== chat) stopLive();
  const now = Date.now();
  if (liveChat !== chat || now - lastOn > RESEND_MS) { tell(chat, true); lastOn = now; liveChat = chat; }
  window.clearTimeout(idle);
  idle = window.setTimeout(stopLive, IDLE_MS);
}

/* ---------- Lengths ---------- */
export const SHOW_SECS = [30, 60, 120, 300, 600];
const AUTO_MIN = 20, AUTO_MAX = 600;

/** How long writing this text would plausibly take: 20 seconds for a few words, 5 minutes and up for a long one. */
export const autoSecs = (text: string): number => Math.min(AUTO_MAX, Math.max(AUTO_MIN, Math.round(15 + text.length / 2)));

export function durLabel(secs: number): string {
  if (secs < 60) return `${secs} seconds`;
  const m = Math.floor(secs / 60), s = secs % 60;
  return `${m} ${m === 1 ? "minute" : "minutes"}${s >= 15 ? ` ${s} s` : ""}`;
}

/* ---------- What you chose for scheduled messages (kept on this device) ---------- */
export type Pause = [number, number];
export type TypingMode = "off" | "auto" | "custom";
/** Typing before a scheduled message. `secs` and `pauses` are the Custom plan; Auto asks the server. */
export interface BeforePrefs { mode: TypingMode; secs: number; pauses: Pause[] }
export const MAX_TYPING_SECS = 15 * 60;
const KEY = "quipu.schedTyping3", MIN_PAUSE = 1;
const MODES: TypingMode[] = ["off", "auto", "custom"];

/** Pauses in order, inside the show (a second of typing stays at each end), joined where they touch. */
export function tidyPauses(list: Pause[], secs: number): Pause[] {
  const out: Pause[] = [];
  const cut = list.map(([a, b]): Pause => [Math.max(1, Math.round(Math.min(a, b))), Math.min(secs - 1, Math.round(Math.max(a, b)))])
    .filter(([a, b]) => b - a >= MIN_PAUSE).sort((x, y) => x[0] - y[0]);
  for (const [a, b] of cut) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}

/** The same shape at another length. */
export const scalePauses = (list: Pause[], from: number, to: number): Pause[] => tidyPauses(list.map(([a, b]): Pause => [a * to / from, b * to / from]), to);

export function beforePrefs(): BeforePrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<BeforePrefs>;
    const secs = typeof p.secs === "number" && p.secs >= 5 && p.secs <= MAX_TYPING_SECS ? Math.round(p.secs) : 30;
    return { mode: MODES.includes(p.mode as TypingMode) ? p.mode as TypingMode : "off", secs, pauses: tidyPauses(Array.isArray(p.pauses) ? p.pauses : [], secs) };
  } catch { return { mode: "off", secs: 30, pauses: [] }; }
}
export function saveBeforePrefs(p: BeforePrefs): void { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode */ } }

/** 75 → "1:15". */
export const clock = (secs: number): string => `${Math.floor(secs / 60)}:${String(Math.round(secs) % 60).padStart(2, "0")}`;
/** "1:15", "75" or "1m 15" → 75; null when it is not a time. */
export function parseClock(text: string): number | null {
  const m = /^\s*(?:(\d{1,2})\s*[:.m]\s*)?(\d{1,3})\s*s?\s*$/.exec(text);
  return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : null;
}

/* ---------- The wait after "when they reply / read / start typing" (kept on this device) ---------- */
export const MAX_WAIT_SECS = 3600;
const WAIT_KEY = "quipu.schedWait";
export function waitPrefs(): Pause {
  try {
    const [a, b] = JSON.parse(localStorage.getItem(WAIT_KEY) || "[0,0]") as number[];
    return Number.isFinite(a) && Number.isFinite(b) && a >= 0 && a <= b && b <= MAX_WAIT_SECS ? [Math.round(a), Math.round(b)] : [0, 0];
  } catch { return [0, 0]; }
}
export function saveWaitPrefs(w: Pause): void { try { localStorage.setItem(WAIT_KEY, JSON.stringify(w)); } catch { /* private mode */ } }
/** "5 seconds", "5 to 10 seconds", "1 minute to 2 minutes". */
export const waitLabel = ([a, b]: Pause): string => a === b ? durLabel(a) : a < 60 && b < 60 ? `${a} to ${b} seconds` : `${durLabel(a)} to ${durLabel(b)}`;

/* ---------- Auto: the server works the plan out from the message ---------- */
export interface AutoPlan { text: string; secs: number; pauses: Pause[]; why: string }
const AUTO_WAIT_MS = 700;

/** The plan when the server cannot be asked: from the length alone, steady. */
const localPlan = (text: string): AutoPlan => ({ text, secs: Math.min(600, Math.max(8, Math.round(8 + text.length / 2))), pauses: [], why: "From the length of the message" });

/** The Auto plan for the text being written: asked a moment after the last key. `loading` while the answer is on its way. */
export function useAutoPlan(text: string, on: boolean): { plan: AutoPlan | null; loading: boolean } {
  const [plan, setPlan] = useState<AutoPlan | null>(null);
  const t = text.trim();
  useEffect(() => {
    if (!on || !t) return;
    let live = true;
    const timer = window.setTimeout(() => {
      getBackend().then(b => b.suggestTyping(t))
        .then(r => { if (live) setPlan({ text: t, secs: r.secs, pauses: tidyPauses(r.pauses, r.secs), why: r.why }); })
        .catch(() => { if (live) setPlan(localPlan(t)); });
    }, AUTO_WAIT_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [t, on]);
  const fresh = on && plan?.text === t ? plan : null;
  return { plan: fresh, loading: on && !!t && !fresh };
}

/** The show to ask the server for, or undefined when typing is off. Auto with no answer yet goes by the length. */
export function askFor(p: BeforePrefs, text: string, auto: AutoPlan | null): TypingAsk | undefined {
  if (p.mode === "off") return undefined;
  if (p.mode === "custom") return { secs: p.secs, rewrite: false, pauses: p.pauses };
  const plan = auto ?? localPlan(text.trim());
  return { secs: plan.secs, rewrite: false, pauses: plan.pauses };
}

/* ---------- A show started by hand ---------- */
let shows: Record<string, number> = {};
const subs = new Set<() => void>();
const timers: Record<string, number> = {};

function setShow(chat: string, until: number | null): void {
  window.clearTimeout(timers[chat]);
  const next = { ...shows };
  if (until && until > Date.now()) {
    next[chat] = until;
    timers[chat] = window.setTimeout(() => setShow(chat, null), until - Date.now());
  } else delete next[chat];
  shows = next;
  subs.forEach(f => f());
}

/** When the chat's show ends (Unix ms), or null when none runs. */
export function useShow(chat: string): number | null {
  const all = useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => shows);
  return all[chat] ?? null;
}

export async function loadShow(chat: string): Promise<void> {
  try { setShow(chat, await (await getBackend()).typingShow(chat)); } catch { /* the sheet shows the start rows */ }
}

export async function startShow(chat: string, name: string, ask: TypingAsk): Promise<void> {
  try {
    setShow(chat, await (await getBackend()).showTyping(chat, ask));
    toast(`${name} sees you typing for ${durLabel(ask.secs)}`);
  } catch (e) { toast(reason(e, "Couldn't show typing. Try again")); }
}

export async function stopShow(chat: string): Promise<void> {
  try { await (await getBackend()).stopTyping(chat); setShow(chat, null); toast("Typing stopped"); }
  catch (e) { toast(reason(e, "Couldn't stop it. Try again")); }
}
