/* Videos saved for people from the Feed. Loaded once and after every change; the chat's message box shows how
   many are waiting for that person, and "Use" puts one link in the box (the owner sends it like any message). */
import { useEffect, useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { Saved } from "../core/types";
import { closeSheet, toast } from "./actions";
import { setDraft } from "./chatActions";
import { reason } from "./groupActions";
import { getState } from "./store";

let list: Saved[] | null = null;
let loading = false;
const subs = new Set<() => void>();
const put = (l: Saved[]) => { list = l; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export async function loadSaved(): Promise<void> {
  if (loading) return;
  loading = true;
  try { put(await (await getBackend()).saved()); } catch { put(list ?? []); /* an older server */ } finally { loading = false; }
}

/** Everything saved, oldest first. */
export function useSaved(): Saved[] {
  const l = useSyncExternalStore(subscribe, () => list);
  useEffect(() => { if (list === null) void loadSaved(); }, []);
  return l ?? [];
}

export const savedFor = (l: Saved[], chatId: string) => l.filter(x => x.chat === chatId);

export async function saveFor(chatId: string, url: string): Promise<void> {
  try {
    put(await (await getBackend()).saveFor(chatId, url));
    const c = getState().chats.find(x => x.id === chatId);
    closeSheet();
    toast(`Saved for ${c?.name ?? "them"}`);
  } catch (e) { toast(reason(e, "Couldn't save that video")); }
}

export async function removeSaved(id: number, quiet = false): Promise<void> {
  try {
    put(await (await getBackend()).removeSaved(id));
    if (!quiet) toast("Removed");
  } catch (e) { toast(reason(e, "Couldn't remove that")); }
}

/** Puts the saved link in the message box and takes it off the list. */
export function putSavedInDraft(x: Saved): void {
  const d = getState().draft.trim();
  setDraft(d ? `${d} ${x.url}` : x.url);
  closeSheet();
  void removeSaved(x.id, true);
}
