/* Send check for "Be careful" chats: before a message goes, the server's AI reads it and may hold it back (personal
   data, money, insults). Held text stays in the field with a calm bar: use the safer version, talk it over with Ask AI,
   send anyway, or dismiss. Never a modal, and text sent anyway is not checked again. */
import { useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { GuardResult } from "../core/types";
import { showAi } from "./actions";
import { prefillAi } from "./aiActions";
import { send, setDraft } from "./chatActions";
import { chatById } from "./selectors";
import { getState } from "./store";

const CHECK_MS = 10_000;
const MAX_QUESTION = 500;

/** The check for one exact draft in one chat. `hold`: held back; `error`: could not check. */
export interface GuardView { chatId: string; text: string; checking: boolean; hold?: GuardResult; error?: string }

let view: GuardView | null = null;
const subs = new Set<() => void>();
const put = (v: GuardView | null) => { view = v; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** The check for what the open chat's field holds now; an edited draft or another chat shows nothing. */
export function useGuard(chatId: string, draft: string): GuardView | null {
  const v = useSyncExternalStore(subscribe, () => view);
  return v && v.chatId === chatId && v.text === draft ? v : null;
}

/** Still the same chat and the same text as when the check started. */
const unchanged = (chatId: string, text: string) => getState().open === chatId && getState().draft === text;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise((ok, fail) => {
    const t = window.setTimeout(() => fail(new Error("timeout")), CHECK_MS);
    p.then(v => { window.clearTimeout(t); ok(v); }, e => { window.clearTimeout(t); fail(e); });
  });
}

/** The composer's send: careful chats are checked first, everyone else sends at once. */
export async function guardedSend(): Promise<void> {
  const s = getState(), c = chatById(s, s.open);
  if (!c || c.group || c.trust !== "careful" || !s.draft.trim()) { send(); return; }
  const text = s.draft;
  if (view && view.chatId === c.id && view.text === text) return; // checking, or already held: the bar says so
  put({ chatId: c.id, text, checking: true });
  try {
    const r = await withTimeout((await getBackend()).guard(c.id, text));
    if (!unchanged(c.id, text)) { put(null); return; }
    if (!r.hold) { put(null); send(); return; }
    put({ chatId: c.id, text, checking: false, hold: r });
  } catch {
    if (unchanged(c.id, text)) put({ chatId: c.id, text, checking: false, error: "Couldn't check this message" });
    else put(null);
  }
}

/** Sends exactly the held draft, skipping the check this once. */
export function sendAnyway(): void {
  const v = view;
  put(null);
  if (v && unchanged(v.chatId, v.text)) send();
}

/** Puts the safer wording in the field; the owner still sends it. */
export function takeSafer(): void {
  const safer = view?.hold?.safer;
  put(null);
  if (!safer) return;
  setDraft(safer);
  window.setTimeout(() => document.getElementById("msg")?.focus(), 0);
}

/** Opens Ask AI with a question about the held message, ready to send. */
export function talkItOver(): void {
  const v = view, c = chatById(getState(), v?.chatId ?? null);
  if (!v || !c) return;
  const why = v.hold?.why ? ` Quipu held it back: ${v.hold.why}.` : "";
  const room = MAX_QUESTION - 160 - c.name.length - why.length;
  const text = v.text.length > room ? `${v.text.slice(0, Math.max(0, room - 1))}…` : v.text;
  put(null);
  prefillAi(`I want to write to ${c.name}: "${text}".${why} Help me decide what to send instead.`.slice(0, MAX_QUESTION));
  showAi();
}

export const dismissGuard = () => put(null);
