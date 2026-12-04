/* Catfish checks per chat: loaded when a one-to-one chat opens, run automatically for a new person who has none,
   and again on request. Kept here (not in the app store) because only the chat card and the check sheet read them. */
import { useEffect, useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { CheckState } from "../core/types";
import { reason } from "./groupActions";

export interface CheckView extends CheckState { running: boolean; error?: string }

let views: Record<string, CheckView> = {};
const subs = new Set<() => void>();
const put = (id: string, v: CheckView) => { views = { ...views, [id]: v }; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Runs the check now; the result replaces the saved one. */
export async function runCheck(chatId: string): Promise<void> {
  const cur = views[chatId] ?? { new: false, check: null, canSearch: false, running: false };
  if (cur.running) return;
  put(chatId, { ...cur, running: true, error: undefined });
  try {
    const check = await (await getBackend()).runCatfishCheck(chatId);
    put(chatId, { ...views[chatId], check, running: false });
  } catch (e) {
    put(chatId, { ...views[chatId], running: false, error: reason(e, "Couldn't check. Try again") });
  }
}

async function load(chatId: string): Promise<void> {
  try {
    const v = await (await getBackend()).catfishCheck(chatId);
    put(chatId, { ...v, running: views[chatId]?.running ?? false });
    if (v.new && !v.check) void runCheck(chatId); // a new person the server has not checked yet
  } catch { /* an older server without the check: show nothing */ }
}

/** The chat's check, loaded once per chat while the app runs. */
export function useCheck(chatId: string, enabled = true): CheckView | undefined {
  const v = useSyncExternalStore(subscribe, () => views[chatId]);
  useEffect(() => { if (enabled && !views[chatId]) void load(chatId); }, [chatId, enabled]);
  return v;
}
