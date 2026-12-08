/* "Coming up" on Home: dates people mentioned about their own life (a birthday, an exam, a flight) that the server
   kept. Loaded when Home shows and every 10 minutes. Removing a row forgets that date for good. */
import { useEffect, useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { DateNote } from "../core/types";
import { toast } from "./actions";
import { reason } from "./groupActions";

const REFRESH_MS = 10 * 60_000;

let notes: DateNote[] | null = null;
const subs = new Set<() => void>();
const put = (d: DateNote[]) => { notes = d; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export async function loadDates(): Promise<void> {
  try { put(await (await getBackend()).dates()); } catch { put(notes ?? []); /* an older server: no section */ }
}

export function useDates(): DateNote[] | null {
  const d = useSyncExternalStore(subscribe, () => notes);
  useEffect(() => {
    void loadDates();
    const t = window.setInterval(() => { void loadDates(); }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, []);
  return d;
}

/** Forgets one date: the row leaves at once and comes back if the server refuses. */
export async function removeDate(id: number): Promise<void> {
  const old = notes?.find(d => d.id === id);
  put((notes ?? []).filter(d => d.id !== id));
  try { await (await getBackend()).removeDate(id); toast("Removed"); }
  catch (e) {
    if (old && !notes?.some(d => d.id === id)) put([...(notes ?? []), old].sort((a, b) => a.inDays - b.inDays));
    toast(reason(e, "Couldn't remove that. Try again"));
  }
}

/** "Today", "Tomorrow", "In 3 days · Fri 11 Dec". */
export function dayLabel(d: DateNote): string {
  const day = new Date(`${d.day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  if (d.inDays <= 0) return "Today";
  if (d.inDays === 1) return `Tomorrow · ${day}`;
  return `In ${d.inDays} days · ${day}`;
}
