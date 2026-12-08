/* "Typing…" shown to the other person: live while you really write (only when you appear online), a show
   you start by hand, and the show that plays before a scheduled message. The server does the showing. */
import { useSyncExternalStore } from "react";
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
export const BEFORE_SECS = [20, 60, 120, 300, 600];
const AUTO_MIN = 20, AUTO_MAX = 600;

/** How long writing this text would plausibly take: 20 seconds for a few words, 5 minutes and up for a long one. */
export const autoSecs = (text: string): number => Math.min(AUTO_MAX, Math.max(AUTO_MIN, Math.round(15 + text.length / 2)));

export function durLabel(secs: number): string {
  if (secs < 60) return `${secs} seconds`;
  const m = Math.floor(secs / 60), s = secs % 60;
  return `${m} ${m === 1 ? "minute" : "minutes"}${s >= 15 ? ` ${s} s` : ""}`;
}

/* ---------- What you chose for scheduled messages (kept on this device) ---------- */
export type BeforePick = "off" | "auto" | number;
export interface BeforePrefs { pick: BeforePick; rewrite: boolean }
const KEY = "quipu.schedTyping";

export function beforePrefs(): BeforePrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<BeforePrefs>;
    const pick = p.pick === "auto" || (typeof p.pick === "number" && BEFORE_SECS.includes(p.pick)) ? p.pick : "off";
    return { pick, rewrite: p.rewrite !== false };
  } catch { return { pick: "off", rewrite: true }; }
}
export function saveBeforePrefs(p: BeforePrefs): void { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode */ } }

/** The show to ask the server for, or undefined when typing is off. */
export function askFor(p: BeforePrefs, text: string): TypingAsk | undefined {
  if (p.pick === "off") return undefined;
  return { secs: p.pick === "auto" ? autoSecs(text) : p.pick, rewrite: p.rewrite };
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
