/* New groups: made on the app itself (WhatsApp or Instagram) through social-core; the chat then arrives by sync. */
import { getBackend } from "../core/backend";
import type { Platform } from "../core/types";
import { closeSheet, openChat, toast } from "./actions";
import { getState } from "./store";

/** How long to wait for the new group to arrive before just saying it was made. */
const ARRIVE_MS = 15000;
const POLL_MS = 500;

/** The server's own words from a failed call ("POST /groups failed: 400 Pick at least 1 person" → the reason). */
export function reason(e: unknown, fallback: string): string {
  const m = e instanceof Error ? /failed: \d+ (.+)$/s.exec(e.message) : null;
  return m?.[1]?.trim() || fallback;
}

export async function makeGroup(pf: Platform, name: string, chats: string[]): Promise<boolean> {
  toast("Making the group…");
  try {
    const id = await (await getBackend()).createGroup(pf, name.trim(), chats);
    closeSheet();
    const t0 = Date.now();
    const wait = () => {
      if (getState().chats.some(c => c.id === id)) { openChat(id); toast("Group made"); return; }
      if (Date.now() - t0 < ARRIVE_MS) window.setTimeout(wait, POLL_MS);
      else toast("Group made. It shows in your chats in a moment");
    };
    wait();
    return true;
  } catch (e) {
    toast(reason(e, "Couldn't make the group. Try again"));
    return false;
  }
}
