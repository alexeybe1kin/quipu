/* The Feed tab (desktop app): TikTok or Instagram in a webview over the right pane (src-tauri/src/feed.rs), and
   the daily time limit. You pick the day's limit when you open the feed; time counts only while the feed is on
   screen and not paused; the limit can change while time is left, and once it is used up it is closed until tomorrow. */
import { openSheet } from "./actions";

/** The day's limit, in minutes, to pick from. */
export const FEED_CHOICES_MIN = [5, 10, 15, 20, 30, 45, 60];
const DEFAULT_MIN = 15;
const MIN_MS = 60_000;
const KEY = "quipu.feedTime";
const LAST_KEY = "quipu.feedLimit";

export const feedSupported = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window && !/android|iphone|ipad/i.test(navigator.userAgent);

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

export interface Box { x: number; y: number; w: number; h: number }
export const showFeed = (site: number, b: Box) => invoke<void>("feed_show", { site, ...b });
export const hideFeed = () => (feedSupported() ? invoke<void>("feed_hide").catch(() => undefined) : Promise.resolve());
export const feedSite = (site: number) => invoke<void>("feed_site", { site });

const today = () => new Date().toLocaleDateString("en-CA");

interface Day { day: string; ms: number; limit?: number } // limit: today's choice in ms, missing until picked

function read(): Day {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Day | null;
    if (v && v.day === today()) return v;
  } catch { /* unreadable: start the day fresh */ }
  return { day: today(), ms: 0 };
}
function write(d: Day): void {
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* private window: counts for this visit only */ }
}

/** Time on the feed today, in ms. */
export const usedToday = (): number => read().ms;

export function addUsed(ms: number): number {
  const d = read();
  write({ ...d, ms: d.ms + ms });
  return d.ms + ms;
}

/** Today's limit in ms, or null when it has not been picked yet. */
export const limitToday = (): number | null => read().limit ?? null;

/** The limit picked last time, in minutes: the suggestion for the next day. */
export function lastLimitMin(): number {
  try { const n = Number(localStorage.getItem(LAST_KEY)); return FEED_CHOICES_MIN.includes(n) ? n : DEFAULT_MIN; } catch { return DEFAULT_MIN; }
}

/** The limit offered first when the feed opens (set in the first-run setup). */
export function setDefaultLimit(min: number): void {
  if (!FEED_CHOICES_MIN.includes(min)) return;
  try { localStorage.setItem(LAST_KEY, String(min)); } catch { /* not remembered */ }
}

/** Sets today's limit. Refused (false) once today's limit is used up: it stays closed until tomorrow. */
export function setLimitToday(min: number): boolean {
  const d = read();
  if (!FEED_CHOICES_MIN.includes(min) || (d.limit !== undefined && d.ms >= d.limit)) return false;
  write({ ...d, limit: min * MIN_MS });
  try { localStorage.setItem(LAST_KEY, String(min)); } catch { /* not remembered */ }
  return true;
}

let listening = false;
/** "Save for…" in the feed: open the person picker with that video's link. */
export async function listenForSaves(): Promise<void> {
  if (listening || !feedSupported()) return;
  listening = true;
  const { listen } = await import("@tauri-apps/api/event");
  await listen<string>("feed-save", e => { if (typeof e.payload === "string") openSheet("savefor", undefined, e.payload); });
}

/** Quipu's "Save for…" button: the feed answers with the video on screen (then the person picker opens). */
export const saveFromFeed = () => invoke<void>("feed_save");
