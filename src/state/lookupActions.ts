/* Look up: public accounts under the same user name as a contact. Loaded when the sheet opens, run on request
   (with the user name their app knows, or one you type), and linked to the contact one by one, by hand. */
import { useEffect, useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { LookupState } from "../core/types";
import { toast } from "./actions";
import { reason } from "./groupActions";

export interface LookupView extends LookupState { running: boolean; error?: string }

let views: Record<string, LookupView> = {};
const subs = new Set<() => void>();
const put = (id: string, v: LookupView) => { views = { ...views, [id]: v }; subs.forEach(f => f()); };
const EMPTY: LookupView = { lookup: null, links: [], running: false };

export async function runLookup(chatId: string, handle?: string): Promise<void> {
  const cur = views[chatId] ?? EMPTY;
  if (cur.running) return;
  put(chatId, { ...cur, running: true, error: undefined });
  try { put(chatId, { ...await (await getBackend()).runLookup(chatId, handle), running: false }); }
  catch (e) { put(chatId, { ...(views[chatId] ?? EMPTY), running: false, error: reason(e, "Couldn't look them up. Try again") }); }
}

export function useLookup(chatId: string): LookupView | undefined {
  const v = useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => views[chatId]);
  useEffect(() => {
    if (views[chatId]) return;
    getBackend().then(b => b.lookup(chatId)).then(s => put(chatId, { ...s, running: views[chatId]?.running ?? false }))
      .catch(() => put(chatId, { ...EMPTY, error: "Look up needs a newer server" }));
  }, [chatId]);
  return v;
}

/** Links or unlinks one found account on the contact. */
export async function setLinked(chatId: string, url: string, on: boolean): Promise<void> {
  try {
    const b = await getBackend();
    const s = on ? await b.linkAccount(chatId, url) : await b.unlinkAccount(chatId, url);
    put(chatId, { ...s, running: views[chatId]?.running ?? false });
    toast(on ? "Linked to this contact" : "Unlinked");
  } catch (e) { toast(reason(e, "Couldn't save that. Try again")); }
}
