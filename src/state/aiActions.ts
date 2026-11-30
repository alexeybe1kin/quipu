/* Ask AI: questions about your messages, answered by the AI on the server's computer (it streams back as
   "ai" events). Chats with "AI can read this chat" off are left out. */
import { getBackend } from "../core/backend";
import type { ServerEvent } from "../core/types";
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
      ...t, content: t.content + (e.text ?? ""), busy: !e.done, ...(e.error ? { error: e.error } : {}),
    }),
  }));
}

export const clearAi = (): void => { if (!aiBusy()) setState({ ai: [] }); };
