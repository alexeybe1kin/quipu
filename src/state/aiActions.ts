/* Ask AI: questions about your messages, answered by the model chosen in Settings > AI (it streams back as
   "ai" events). Chats with "AI can read this chat" off are left out. */
import { getBackend } from "../core/backend";
import type { AiChange, ServerEvent } from "../core/types";
import { reason } from "./groupActions";
import { getState, setState } from "./store";

type AiEvent = Extract<ServerEvent, { type: "ai" }>;

export const aiBusy = (): boolean => getState().ai.some(t => t.busy);

export async function askAi(question: string): Promise<void> {
  const q = question.trim();
  if (!q || aiBusy()) return;
  const s = getState();
  const history = s.ai;
  const skip = s.chats.filter(c => c.aiOff).map(c => c.id);
  setState({ ai: [...history, { role: "user", content: q }, { role: "assistant", content: "", busy: true }] });
  try {
    const id = await (await getBackend()).askAi(q, history, skip);
    setState(st => ({ ai: st.ai.map((t, i) => (i === st.ai.length - 1 && t.busy && !t.id ? { ...t, id } : t)) }));
  } catch (e) {
    setState(st => ({ ai: st.ai.map(t => (t.busy && !t.id ? { ...t, busy: false, error: reason(e, "Couldn't ask. Try again") } : t)) }));
  }
}

/** One streamed piece of an answer. */
export function aiPiece(e: AiEvent): void {
  setState(st => ({
    ai: st.ai.map(t => t.id !== e.id ? t : {
      ...t, content: t.content + (e.text ?? ""), busy: !e.done, ...(e.error ? { error: e.error } : {}), ...(e.read ? { read: e.read } : {}),
    }),
  }));
}

/** Loads which model answers Ask AI (once; Settings > AI keeps it current). */
export async function loadAiConfig(force = false): Promise<void> {
  if (getState().aiConf && !force) return;
  try { setState({ aiConf: await (await getBackend()).aiConfig() }); } catch { /* the sheet shows its own error */ }
}

/** Saves the choice; returns an error for the sheet to show, or null. */
export async function saveAiConfig(change: AiChange): Promise<string | null> {
  try {
    setState({ aiConf: await (await getBackend()).setAiConfig(change) });
    return null;
  } catch (e) { return reason(e, "Couldn't save. Try again"); }
}

/* A question handed to Ask AI from elsewhere (the send check's "Talk it over"): the field shows it, the owner sends it. */
let prefill: string | null = null;
const prefillSubs = new Set<(q: string) => void>();
export function prefillAi(question: string): void {
  prefill = question;
  prefillSubs.forEach(f => f(question));
}
/** The waiting question, once (for a field that mounts after prefillAi). */
export function takeAiPrefill(): string | null {
  const q = prefill;
  prefill = null;
  return q;
}
/** Live prefills for a field that is already on screen. */
export function onAiPrefill(f: (q: string) => void): () => void {
  prefillSubs.add(f);
  return () => { prefillSubs.delete(f); };
}

export const clearAi = (): void => { if (!aiBusy()) setState({ ai: [] }); };
