/* Home's daily recap and the cards the owner closed there. Loaded when Home shows and every 5 minutes; every 4 s
   while the server is writing a new recap. Closing is saved on the server, so the phone and the computer agree. */
import { useEffect, useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { RecapState } from "../core/types";
import { toast } from "./actions";
import { reason } from "./groupActions";

const IDLE_MS = 5 * 60_000;
const WORKING_MS = 4_000;

let state: RecapState | null = null;
const subs = new Set<() => void>();
const put = (s: RecapState) => { state = s; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export async function loadRecap(): Promise<void> {
  try { put(await (await getBackend()).recap()); } catch { /* an older server: no recap */ }
}

/** The recap state; polls faster while a new recap is being written. */
export function useRecap(): RecapState | null {
  const s = useSyncExternalStore(subscribe, () => state);
  const working = !!s?.working;
  useEffect(() => {
    void loadRecap();
    const t = window.setInterval(() => { void loadRecap(); }, working ? WORKING_MS : IDLE_MS);
    return () => window.clearInterval(t);
  }, [working]);
  return s;
}

export async function refreshRecap(): Promise<void> {
  try { put(await (await getBackend()).refreshRecap()); } catch (e) { toast(reason(e, "Couldn't start a new recap")); }
}

/** Hides a Home card until something newer than `until`; undo shows it again. */
export async function closeOnHome(key: string, until: number, label: string): Promise<void> {
  if (!state) return;
  const before = state.closed;
  put({ ...state, closed: { ...before, [key]: until } });
  try {
    const closed = await (await getBackend()).closeHome(key, until);
    if (state) put({ ...state, closed });
    toast(label, () => void reopenOnHome(key));
  } catch (e) {
    if (state) put({ ...state, closed: before });
    toast(reason(e, "Couldn't hide that. Try again"));
  }
}

async function reopenOnHome(key: string): Promise<void> {
  try {
    const closed = await (await getBackend()).closeHome(key, 0);
    if (state) put({ ...state, closed });
  } catch (e) { toast(reason(e, "Couldn't undo that")); }
}

/** A card is shown while it has something newer than what was closed. */
export const isClosed = (s: RecapState | null, key: string, newest: number): boolean => !!s && (s.closed[key] ?? 0) >= newest;
