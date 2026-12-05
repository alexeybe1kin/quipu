/* "Same person?" asks for Home: accounts on different apps the server thinks may be one person. Loaded when Home shows,
   every 5 minutes, and when the number of chats changes (a new chat may make a new pair). Chats are never merged here:
   "Same person" only links the two accounts on one contact card. */
import { useEffect, useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { MatchAsk } from "../core/types";
import { toast } from "./actions";
import { reason } from "./groupActions";
import { useStore } from "./store";

const REFRESH_MS = 5 * 60_000;

let asks: MatchAsk[] | null = null;
const subs = new Set<() => void>();
const put = (m: MatchAsk[]) => { asks = m; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export async function loadMatches(): Promise<void> {
  try { put(await (await getBackend()).matches()); } catch { put(asks ?? []); /* an older server: no section */ }
}

/** Open "Same person?" questions, oldest first as the server sends them. */
export function useMatches(): MatchAsk[] | null {
  const m = useSyncExternalStore(subscribe, () => asks);
  const count = useStore().chats.length;
  useEffect(() => { void loadMatches(); }, [count]);
  useEffect(() => {
    const t = window.setInterval(() => { void loadMatches(); }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, []);
  return m;
}

/** Answers one question: the row leaves at once and comes back if the server refuses. */
export async function answerMatch(id: number, same: boolean): Promise<void> {
  const ask = asks?.find(m => m.id === id);
  put((asks ?? []).filter(m => m.id !== id));
  try {
    await (await getBackend()).answerMatch(id, same);
    toast(same ? "Linked on their contact card" : "Okay, they stay separate");
  } catch (e) {
    if (ask && !asks?.some(m => m.id === id)) put([...(asks ?? []), ask]);
    toast(reason(e, "Couldn't save that. Try again"));
  }
}
