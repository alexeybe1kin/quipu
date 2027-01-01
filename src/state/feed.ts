/* The Feed tab (desktop and Android apps): TikTok or Instagram in a webview laid over its box (src-tauri/src/feed.rs),
   and the daily time limit. You pick the day's limit when you open the feed; time counts only while the feed is on
   screen and not paused; the limit can change while time is left, and once it is used up it is closed until tomorrow. */
import { inTauri, invoke } from "../core/native";
import { openSheet } from "./actions";

/** The day's limit, in minutes, to pick from. */
export const FEED_CHOICES_MIN = [5, 10, 15, 20, 30, 45, 60];
const DEFAULT_MIN = 15;
const MIN_MS = 60_000;
const KEY = "quipu.feedTime";
const LAST_KEY = "quipu.feedLimit";

export const feedSupported = (): boolean => inTauri() && !/iphone|ipad/i.test(navigator.userAgent);
const onAndroid = (): boolean => /android/i.test(navigator.userAgent);

let site = 0; // the webview outlives the Feed screen, so which site it is on is kept here
export const feedSite = (): number => site;

/** Lays the feed over `r` (screen pixels). Android takes the box in parts of the page, the desktop in pixels. */
export function showFeed(r: DOMRect): Promise<unknown> {
  const [w, h] = onAndroid() ? [window.innerWidth, window.innerHeight] : [1, 1];
  return invoke("feed_show", { site, x: r.left / w, y: r.top / h, w: r.width / w, h: r.height / h });
}
export const hideFeed = (): Promise<unknown> => (feedSupported() ? invoke("feed_hide").catch(() => undefined) : Promise.resolve());

export function setFeedSite(n: number): void {
  site = n;
  void invoke("feed_site", { site }).catch(() => undefined); // not open yet: it opens on this site
}

/** The phone's Back inside the feed; false when there is nothing to go back to. */
export const feedBack = async (): Promise<boolean> => (await invoke<boolean>("feed_back").catch(() => false)) ?? false;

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
const saveFor = (link: string) => openSheet("savefor", undefined, link);
/** Desktop: "Save for…" in the feed arrives as an event with that video's link. */
export async function listenForSaves(): Promise<void> {
  if (listening || !feedSupported() || onAndroid()) return;
  listening = true;
  const { listen } = await import("@tauri-apps/api/event");
  await listen<string>("feed-save", e => { if (typeof e.payload === "string") saveFor(e.payload); });
}

/** Quipu's "Save for…" button: the person picker opens with the video on screen (Android answers with its link at once). */
export async function saveFromFeed(): Promise<void> {
  const link = await invoke<string | null>("feed_save").catch(() => null);
  if (link) saveFor(link);
}
