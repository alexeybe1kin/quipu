/* Auto streak for TikTok (Settings > Streaks and the per-chat page). Kept here, not in the app store, because only the
   Settings row, the streak pages and the chat sheet read it. Every save returns the whole state from the server. */
import { useEffect, useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { StreakChat, StreakChatChange, StreakConf, StreakState } from "../core/types";
import { toast } from "./actions";
import { reason } from "./groupActions";

let state: StreakState | null = null;
let loading = false;
const subs = new Set<() => void>();
const put = (s: StreakState) => { state = s; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** This device's time zone; the server sends at the owner's local time. */
const localTz = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

async function load(): Promise<void> {
  if (loading) return;
  loading = true;
  try {
    const s = await (await getBackend()).streak();
    put(s);
    const tz = localTz();
    if (tz && s.conf.tz !== tz) put(await (await getBackend()).setStreak({ tz })); // moved zones: follow quietly
  } catch { /* an older server without streaks: the pages show their loading text */ } finally { loading = false; }
}

/** The streak settings and TikTok chats, loaded once while the app runs (null until then). */
export function useStreak(): StreakState | null {
  const s = useSyncExternalStore(subscribe, () => state);
  useEffect(() => { if (!state) void load(); }, []);
  return s;
}

/** Saves part of the settings (always with this device's time zone). Returns false when the server refused. */
export async function saveStreak(patch: Partial<StreakConf>): Promise<boolean> {
  try {
    put(await (await getBackend()).setStreak({ ...patch, tz: localTz() }));
    return true;
  } catch (e) {
    toast(reason(e, "Couldn't save the streak settings. Try again"));
    return false;
  }
}

/** Saves one chat's streak: mode, own message and own time (null = the global ones). */
export async function saveChatStreak(chatId: string, change: StreakChatChange): Promise<boolean> {
  try {
    put(await (await getBackend()).setChatStreak(chatId, change));
    return true;
  } catch (e) {
    toast(reason(e, "Couldn't save the streak. Try again"));
    return false;
  }
}

/** A chat's change with one field replaced, the rest as saved. */
export const chatChange = (c: StreakChat, p: Partial<StreakChatChange>): StreakChatChange =>
  ({ mode: c.mode, text: c.text, at: c.at, ...p });

/** "21:00" today, "Yesterday 21:00", else "3 Dec". */
export function sentWhen(ts: number): string {
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  return ago === 0 ? `today ${hm}` : ago === 1 ? `yesterday ${hm}` : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

/** The status line for a chat: "On · sent today 21:00", "Follows everyone (on)", "Off". */
export function streakStatus(c: StreakChat): string {
  if (c.mode === "auto") return `Follows everyone (${c.on ? "on" : "off"})`;
  if (!c.on) return "Off";
  return c.last ? `On · sent ${sentWhen(c.last)}` : "On";
}
