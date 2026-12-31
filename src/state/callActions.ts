/* Calls: a tap on a call opens the person in the app it came from, because Quipu cannot place calls itself. */
import { useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { Platform } from "../core/types";
import { PF } from "../ui/Icons";
import { safeUrl } from "../ui/format";
import { toast } from "./actions";
import { getState } from "./store";
import type { ChatView, MsgView } from "./store";

const LINKED: Platform[] = ["wa", "ig", "tg"]; // apps with an address that opens one person

/** Groups have no such address, and TikTok has no calls. */
export const canOpen = (c: ChatView, m: MsgView): boolean => !c.group && !m.deleted && LINKED.includes(m.pf ?? c.pf);

let opening: string | null = null;
const subs = new Set<() => void>();
const set = (id: string | null) => { opening = id; subs.forEach(f => f()); };

/** The message whose app is being opened; the server may need a moment to look the person up. */
export const useOpening = (): string | null =>
  useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => opening);

export async function openCaller(c: ChatView, m: MsgView): Promise<void> {
  if (opening || getState().msgMenu) return; // a long press ends in a click too
  const app = PF[m.pf ?? c.pf].name;
  set(m.id);
  try {
    const url = await (await getBackend()).callLink(c.id, m.id);
    if (!safeUrl(url)) throw new Error("not a web address");
    /* A clicked link, not window.open: in the desktop and phone apps only links are handed to the system. */
    const a = Object.assign(document.createElement("a"), { href: url, target: "_blank", rel: "noopener noreferrer" });
    document.body.append(a);
    a.click();
    a.remove();
  } catch {
    toast(`Couldn't find ${c.name} in ${app}. Open ${app} to call them`);
  } finally {
    set(null);
  }
}
