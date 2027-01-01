/* Translation: the languages the owner reads, working out what language a text is in, and asking the server
   (the AI model from Settings > AI) for a translation. Settings stay on this device; answers are kept on the
   server, so the same text is translated once. */
import { useSyncExternalStore } from "react";
import { franc } from "franc-min";
import { getBackend } from "../core/backend";
import { toast } from "./actions";
import type { ChatView } from "./store";

/** Languages on offer: our code, the name, and franc's code (missing: found by its alphabet alone). */
export const LANGS: { code: string; name: string; iso3?: string }[] = [
  { code: "en", name: "English", iso3: "eng" }, { code: "ru", name: "Russian", iso3: "rus" }, { code: "he", name: "Hebrew" },
  { code: "ar", name: "Arabic", iso3: "arb" }, { code: "uk", name: "Ukrainian", iso3: "ukr" }, { code: "es", name: "Spanish", iso3: "spa" },
  { code: "fr", name: "French", iso3: "fra" }, { code: "de", name: "German", iso3: "deu" }, { code: "it", name: "Italian", iso3: "ita" },
  { code: "pt", name: "Portuguese", iso3: "por" }, { code: "nl", name: "Dutch", iso3: "nld" }, { code: "pl", name: "Polish", iso3: "pol" },
  { code: "tr", name: "Turkish", iso3: "tur" }, { code: "fa", name: "Persian", iso3: "pes" }, { code: "hi", name: "Hindi" },
  { code: "zh", name: "Chinese" }, { code: "ja", name: "Japanese" }, { code: "ko", name: "Korean" }, { code: "el", name: "Greek" },
  { code: "ro", name: "Romanian", iso3: "ron" }, { code: "cs", name: "Czech", iso3: "ces" }, { code: "sv", name: "Swedish", iso3: "swe" },
  { code: "id", name: "Indonesian", iso3: "ind" }, { code: "vi", name: "Vietnamese", iso3: "vie" }, { code: "th", name: "Thai" },
  { code: "ka", name: "Georgian" }, { code: "hy", name: "Armenian" }, { code: "am", name: "Amharic" },
];
export const langName = (code: string): string => LANGS.find(l => l.code === code)?.name ?? "another language";
const BY_ISO3 = new Map(LANGS.filter(l => l.iso3).map(l => [l.iso3 as string, l.code]));

/* ---- settings ---- */

export interface LangPrefs {
  to: string;      // the language to translate into
  read: string[];  // other languages the owner reads: never translated by themselves
  auto: boolean;   // messages in other languages open already translated
  mine: boolean;   // offer to put the owner's draft into the other person's language
}
const KEY = "quipu.lang";

function initial(): LangPrefs {
  const sys = (typeof navigator === "undefined" ? "en" : navigator.language).slice(0, 2).toLowerCase();
  const base: LangPrefs = { to: LANGS.some(l => l.code === sys) ? sys : "en", read: [], auto: false, mine: true };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<LangPrefs> | null;
    if (!v || typeof v !== "object") return base;
    const known = (c: unknown): c is string => typeof c === "string" && LANGS.some(l => l.code === c);
    const to = known(v.to) ? v.to : base.to;
    return { to, read: Array.isArray(v.read) ? v.read.filter(known).filter(c => c !== to) : [], auto: v.auto === true, mine: v.mine !== false };
  } catch { return base; }
}

let prefs = initial();
let version = 0; // grows with every change here: settings, an answer, a choice on one message
const subs = new Set<() => void>();
function changed(): void { version += 1; subs.forEach(f => f()); }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Re-renders on any translation change. */
export function useLang(): LangPrefs {
  useSyncExternalStore(subscribe, () => version);
  return prefs;
}
export function setLangPrefs(patch: Partial<LangPrefs>): void {
  const next = { ...prefs, ...patch };
  prefs = { ...next, read: next.read.filter(c => c !== next.to) };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private window: kept for this visit */ }
  changed();
}
export const reads = (code: string, p: LangPrefs = prefs): boolean => code === p.to || p.read.includes(code);

/* ---- what language is this ---- */

const SCRIPTS: [RegExp, string][] = [
  [/\p{Script=Hebrew}/gu, "he"], [/\p{Script=Cyrillic}/gu, "cyr"], [/\p{Script=Arabic}/gu, "arab"], [/\p{Script=Latin}/gu, "lat"],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, "ja"], [/\p{Script=Hangul}/gu, "ko"], [/\p{Script=Han}/gu, "zh"],
  [/\p{Script=Greek}/gu, "el"], [/\p{Script=Thai}/gu, "th"], [/\p{Script=Devanagari}/gu, "hi"], [/\p{Script=Georgian}/gu, "ka"],
  [/\p{Script=Armenian}/gu, "hy"], [/\p{Script=Ethiopic}/gu, "am"],
];
const LATIN = ["eng", "spa", "fra", "deu", "ita", "por", "nld", "pol", "tur", "ron", "ces", "swe", "ind", "vie"];
const LATIN_MIN = 14; // letters; shorter Latin text is a guess, so it stays "unknown"
const seen = new Map<string, string | null>();

function guess(text: string): string | null {
  const t = text.replace(/https?:\/\/\S+|www\.\S+|@\S+/g, " ");
  let top = "", most = 0, kana = 0;
  for (const [re, tag] of SCRIPTS) {
    const n = t.match(re)?.length ?? 0;
    if (tag === "ja") kana = n;
    if (n > most) { most = n; top = tag; }
  }
  if (most < 2) return null;
  if (top === "zh" && kana > 0) return "ja";
  if (top === "cyr") return /[іїєґ]/i.test(t) ? "uk" : "ru";
  if (top === "arab") return BY_ISO3.get(franc(t, { only: ["arb", "pes"], minLength: 12 })) ?? "ar";
  if (top !== "lat") return top;
  if (most < LATIN_MIN) return null;
  return BY_ISO3.get(franc(t, { only: LATIN, minLength: LATIN_MIN })) ?? null;
}

/** The language of a text as one of our codes, or null when it cannot be told (too short, only emoji or a link). */
export function detect(text: string): string | null {
  const hit = seen.get(text);
  if (hit !== undefined) return hit;
  const g = guess(text);
  if (seen.size > 4000) seen.clear();
  seen.set(text, g);
  return g;
}

/** A language the owner does not read: with automatic translation on, it opens translated. */
export function isForeign(text: string, p: LangPrefs = prefs): boolean {
  const l = detect(text);
  return !!l && !reads(l, p);
}

/** The language the other side writes in, from their latest messages; null when it cannot be told. */
export function chatLang(c: ChatView): string | null {
  const theirs = c.msgs.filter(m => !m.me && !m.deleted && m.t).slice(-12);
  if (!theirs.length) return null;
  const counts = new Map<string, number>();
  for (const m of theirs) { const l = detect(m.t); if (l) counts.set(l, (counts.get(l) ?? 0) + 1); }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : detect(theirs.map(m => m.t).join(". "));
}

/* ---- translations ---- */

export type Tr = { s: "busy" } | { s: "ok"; text: string; from: string } | { s: "err" };
const done = new Map<string, Tr>();          // by language and text
const want = new Map<string, boolean>();     // the owner's choice on one message: translated or original
const queue: { text: string; to: string }[] = [];
const AT_ONCE = 2;
const QUEUE_MAX = 60;
const PAUSE_MS = 60_000;
let running = 0;
let pausedUntil = 0; // after "AI is not set up": no automatic asking for a minute

const keyOf = (to: string, text: string) => `${to}\u0000${text}`;
export const trOf = (text: string): Tr | undefined => done.get(keyOf(prefs.to, text));
export const wantOf = (msgId: string): boolean | undefined => want.get(msgId);

const why = (e: unknown): string => (/failed: \d+ (.+)$/s.exec(e instanceof Error ? e.message : "")?.[1] ?? "").trim() || "Could not translate";

async function run(text: string, to: string, loud: boolean): Promise<void> {
  const k = keyOf(to, text);
  done.set(k, { s: "busy" });
  changed();
  try {
    const r = await (await getBackend()).translate(text, to);
    done.set(k, { s: "ok", text: r.text, from: r.from });
  } catch (e) {
    done.set(k, { s: "err" });
    if (/failed: 409 /.test(e instanceof Error ? e.message : "")) pausedUntil = Date.now() + PAUSE_MS;
    if (loud) toast(why(e));
  }
  changed();
}

function pump(): void {
  while (running < AT_ONCE && queue.length) {
    const job = queue.pop(); // the newest first: that is what is on screen
    if (!job || done.has(keyOf(job.to, job.text))) continue;
    running += 1;
    void run(job.text, job.to, false).finally(() => { running -= 1; pump(); });
  }
}

/** Asks for a translation. `byHand`: the owner tapped, so it goes first, retries a failure and says why it failed. */
export function requestTr(text: string, byHand: boolean): void {
  const to = prefs.to, had = done.get(keyOf(to, text));
  if (had && (had.s !== "err" || !byHand)) return;
  if (byHand) { void run(text, to, true); return; }
  if (Date.now() < pausedUntil || queue.some(j => j.text === text && j.to === to)) return;
  queue.push({ text, to });
  if (queue.length > QUEUE_MAX) queue.shift();
  pump();
}

/** Translate / Original in one message's menu. */
export function toggleTr(msgId: string, text: string, showing: boolean): void {
  want.set(msgId, !showing);
  if (!showing) requestTr(text, true);
  changed();
}

/** The owner's draft in another language, or null when it failed (a toast says why). */
export async function translateDraft(text: string, to: string): Promise<string | null> {
  try { return (await (await getBackend()).translate(text, to)).text; }
  catch (e) { toast(why(e)); return null; }
}
