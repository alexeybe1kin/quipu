/* Starred corrections: people fix a typo by sending the right word with a star ("אותה*", "*there").
   This puts the word into the message it corrects and drops the star message from the list.
   Display only: nothing is sent or stored. When it is not clear which word is meant, both messages stay as
   they are, because a wrong guess would put words in someone's mouth. */
import type { Message } from "./types";

type Range = [number, number];
/** One corrected word: where it stood in the text as sent, and where the right word stands now. */
export interface Fix { was: Range; now: Range }
export type Fixed<T> = T & { fixes?: Fix[] };

const MAX_AGE_MS = 10 * 60_000; // a correction comes soon after the typo
const LOOK_BACK = 6;            // messages to step over, from anyone
const TARGETS = 2;              // the sender's own latest texts to try
const MAX_WORDS = 4;
const TIE_MIN = 4;              // shorter words are too alike to settle a tie

const STAR = /^(?:\*{1,2}\s*([^*\n]+)|([^*\n]+?)\s*\*{1,2})$/;
const WORD = /\d+(?:[:.,]\d+)*(?![\p{L}\p{M}])|[\p{L}\p{M}\p{N}]+(?:['’׳״"][\p{L}\p{M}\p{N}]+)*/gu;
const NOT_WORDS = /https?:\/\/\S+|www\.\S+|@\S+/g;
/** Swapping one of these in on a guess would turn the meaning around. */
const NEGATIONS = new Set(["not", "no", "לא", "אל", "אין", "не", "нет", "ни"]);

/** The corrected words of a star message, or null when it is not one. */
export function starred(text: string): string | null {
  const hit = STAR.exec(text.replace(/[\u200e\u200f\u2066-\u2069]/g, "").trim());
  const t = (hit?.[1] ?? hit?.[2])?.trim().replace(/[.,!]+$/, "");
  if (!t) return null;
  const words = [...t.matchAll(WORD)];
  if (!words.length || words.length > MAX_WORDS) return null;
  // Anything besides words (an emoji, a question mark, a link) would be lost in the merge.
  if (/[^\s,'’"׳״-]/u.test(t.replace(WORD, "")) || (t.length < 2 && !/\d/.test(t))) return null;
  return t;
}

const norm = (s: string): string => s.normalize("NFD").replace(/[\p{M}'’׳״"]/gu, "").replace(/\s+/g, " ").toLowerCase();
const sorted = (s: string): string => [...s].sort().join("");

/** Edits between two words: add, drop or change a letter, or swap two neighbours. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

function sharedLetters(a: string, b: string): number {
  const left = [...b];
  return [...a].filter(ch => { const i = left.indexOf(ch); if (i >= 0) left.splice(i, 1); return i >= 0; }).length;
}

/** Whether `a` looks like a mistyped `b`, at `d` edits apart. */
function close(a: string, b: string, d: number): boolean {
  if ((NEGATIONS.has(a) || NEGATIONS.has(b)) && sorted(a) !== sorted(b)) return false;
  const len = Math.max(a.length, b.length);
  if (len <= 3) return d <= 1 && (a.length === b.length || /(.)\1/.test(a.length > b.length ? a : b)); // to / too
  if (len <= 5) return d <= 1 || (d === 2 && a[0] === b[0] && sharedLetters(a, b) >= len - 1);        // there / their
  return d <= (len <= 8 ? 2 : 3);
}

/** Where in `text` the correction belongs; "none" when nothing is like it, "unclear" when several words are. */
export function findTypo(text: string, right: string): Range | "none" | "unclear" {
  const plain = text.replace(NOT_WORDS, u => " ".repeat(u.length));
  const words = [...plain.matchAll(WORD)].map(m => ({ s: m.index, e: m.index + m[0].length, t: m[0] }));
  const n = [...right.matchAll(WORD)].length;
  if (/^[\d:.,]+$/.test(right)) { // "8*": only when the text has one number
    const nums = words.filter(w => /^\d/.test(w.t));
    if (!nums.length) return "none";
    return nums.length === 1 && nums[0].t !== right ? [nums[0].s, nums[0].e] : "unclear";
  }
  const goal = norm(right);
  let best: { at: Range; d: number; shared: number } | null = null, tie = false;
  for (let k = Math.max(1, n - 1); k <= n + 1; k++) {
    if (k > n && goal.length < 5) continue;
    for (let i = 0; i + k <= words.length; i++) {
      const at: Range = [words[i].s, words[i + k - 1].e];
      const raw = text.slice(...at), had = norm(raw);
      if (raw === right) return "unclear"; // the right word is already there: the star means something else
      const d = distance(had, goal);
      if (!close(had, goal, d)) continue;
      const shared = goal.length >= TIE_MIN ? sharedLetters(had, goal) : 0;
      if (!best || d < best.d || (d === best.d && shared > best.shared)) { best = { at, d, shared }; tie = false; }
      else if (d === best.d && shared === best.shared) tie = true;
    }
  }
  return !best ? "none" : tie ? "unclear" : best.at;
}

/** The correction in the case of the word it replaces: phones capitalise "There*" because it starts a message. */
function inCase(right: string, old: string): string {
  const a = right[0], o = old[0];
  if (norm(right) === norm(old) || /^I\b/.test(right) || (right.length > 1 && right === right.toUpperCase())) return right;
  if (o !== o.toLowerCase()) return a.toUpperCase() + right.slice(1);
  return o !== o.toUpperCase() ? a.toLowerCase() + right.slice(1) : right;
}

function apply<T extends Message>(m: Fixed<T>, at: Range, right: string): Fixed<T> | null {
  const old = m.fixes ?? [];
  if (old.some(f => at[0] < f.now[1] && f.now[0] < at[1])) return null; // that word was already corrected
  const word = inCase(right, m.t.slice(...at)), grow = word.length - (at[1] - at[0]);
  const before = old.filter(f => f.now[0] < at[0]).reduce((n, f) => n + (f.now[1] - f.now[0]) - (f.was[1] - f.was[0]), 0);
  const fixes = old.map((f): Fix => (f.now[0] < at[0] ? f : { was: f.was, now: [f.now[0] + grow, f.now[1] + grow] }));
  fixes.push({ was: [at[0] - before, at[1] - before], now: [at[0], at[0] + word.length] });
  return { ...m, t: m.t.slice(0, at[0]) + word + m.t.slice(at[1]), was: old.length ? m.was : [...(m.was ?? []), m.t],
    fixes: fixes.sort((a, b) => a.now[0] - b.now[0]) };
}

const plainText = (m: Message): boolean => !!m.t && !m.sched && !m.deleted && !m.notice && !m.poll && !m.clip && !m.fwd && m.tick !== "failed";
const sameSender = (a: Message, b: Message): boolean => !!a.me === !!b.me && (!!a.me || (a.uid && b.uid ? a.uid === b.uid : a.who === b.who));

function merge<T extends Message>(msgs: T[]): Fixed<T>[] {
  const quoted = new Set(msgs.map(m => m.reply?.id)); // a star message someone answered stays, so the quote still leads to it
  const out: Fixed<T>[] = [];
  for (const m of msgs) {
    const right = plainText(m) && !m.media && !m.reacts?.length && !quoted.has(m.id) ? starred(m.t) : null;
    if (!right || !fixInto(out, m, right)) out.push(m);
  }
  return out;
}

function fixInto<T extends Message>(out: Fixed<T>[], star: T, right: string): boolean {
  let tried = 0;
  for (let i = out.length - 1; i >= 0 && i >= out.length - LOOK_BACK && tried < TARGETS; i--) {
    const m = out[i];
    if (star.reply && star.reply.id !== m.id) continue; // sent as a reply: it names its message
    if (!sameSender(m, star) || !plainText(m) || starred(m.t)) continue;
    if (m.ts && star.ts && star.ts - m.ts > MAX_AGE_MS) return false;
    tried++;
    const at = findTypo(m.t, right);
    if (at === "none") continue;
    const done = at === "unclear" ? null : apply(m, at, right);
    if (!done) return false;
    // Ticks speak for both: "read" only once the correction is read too.
    out[i] = star.me ? { ...done, read: m.read && star.read, tick: star.tick } : done;
    return true;
  }
  return false;
}

const cache = new WeakMap<Message[], Message[]>(); // a chat's list is replaced, never changed, when a message comes in

/** The messages as shown: starred corrections put into the messages they correct. */
export function mergeFixes<T extends Message>(msgs: T[]): Fixed<T>[] {
  let hit = cache.get(msgs) as Fixed<T>[] | undefined;
  if (!hit) { hit = msgs.some(m => m.t.includes("*")) ? merge(msgs) : msgs; cache.set(msgs, hit); }
  return hit;
}
