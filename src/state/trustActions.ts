/* Trust per person: not set (default), Trust (no scam check, off Home, nothing checked before sending) or Be careful
   (every message the owner sends is checked first). Also hiding a person's scam check from Home. Both are saved on the
   server as chat flags; the app changes first so the screen answers at once. */
import type { Trust } from "../core/types";
import { call, toast } from "./actions";
import { chatById } from "./selectors";
import { getState, updateChat } from "./store";
import type { ChatView } from "./store";

export const trustOf = (c: ChatView): Trust => c.trust ?? "none";

export const TRUST_NAME: Record<Trust, string> = { none: "Not set", trusted: "Trust", careful: "Be careful" };
export const TRUST_NOTE: Record<Trust, string> = {
  none: "Quipu checks new people for scam signs",
  trusted: "No scam check, and nothing you send is checked",
  careful: "Quipu reads what you send first and holds back anything risky",
};

/** Sets the level; returns the one it had (for Undo). */
export function setTrust(id: string, t: Trust): Trust {
  const c = chatById(getState(), id);
  if (!c) return "none";
  const was = trustOf(c);
  if (was === t) return was;
  updateChat(id, x => ({ ...x, trust: t === "none" ? undefined : t }));
  call(b => b.setChatFlags(id, { trust: t }));
  return was;
}

/** Trust or Be careful from Home's New people, with a toast and Undo. */
export function trustFromHome(id: string, t: "trusted" | "careful"): void {
  const name = chatById(getState(), id)?.name ?? "them";
  const was = setTrust(id, t);
  toast(t === "trusted" ? `You trust ${name}` : `Quipu will check what you send to ${name}`, () => { setTrust(id, was); });
}

function setScamHidden(id: string, scamHidden: boolean): void {
  updateChat(id, x => ({ ...x, scamHidden }));
  call(b => b.setChatFlags(id, { scamHidden }));
}

/** Closes a person's scam check on Home (the check stays on their person page). */
export function hideFromHome(id: string): void {
  setScamHidden(id, true);
  toast("Hidden from Home", () => setScamHidden(id, false));
}
