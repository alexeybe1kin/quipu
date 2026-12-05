/* The Feed tab (desktop app): TikTok or Instagram in a webview over the right pane (src-tauri/src/feed.rs), and
   the daily time limit. Time counts only while the feed is on screen; at the limit it closes until tomorrow. */
import { openSheet } from "./actions";

export const FEED_LIMIT_MS = 15 * 60_000;
const KEY = "quipu.feedTime";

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

/** Time on the feed today, in ms. */
export function usedToday(): number {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as { day: string; ms: number } | null;
    return v && v.day === today() ? v.ms : 0;
  } catch { return 0; }
}

export function addUsed(ms: number): number {
  const total = usedToday() + ms;
  try { localStorage.setItem(KEY, JSON.stringify({ day: today(), ms: total })); } catch { /* private window */ }
  return total;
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
