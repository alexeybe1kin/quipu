/* The words of a voice message, written out by the server's speech engine. Asked for by hand, kept for the
   session here and for good on the server. */
import { useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import { reason } from "./groupActions";

export type VoiceText = { s: "busy" } | { s: "ok"; text: string } | { s: "err"; why: string };

let all: Record<string, VoiceText> = {};
const subs = new Set<() => void>();
const put = (id: string, v: VoiceText) => { all = { ...all, [id]: v }; subs.forEach(f => f()); };

export function useVoiceText(msgId: string): VoiceText | undefined {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => all)[msgId];
}

export function requestVoiceText(chatId: string, msgId: string, lang?: string): void {
  if (all[msgId]?.s === "busy" || all[msgId]?.s === "ok") return;
  put(msgId, { s: "busy" });
  getBackend().then(b => b.transcript(chatId, msgId, lang)).then(
    h => put(msgId, h.text ? { s: "ok", text: h.text } : { s: "err", why: "No words in this one" }),
    e => put(msgId, { s: "err", why: reason(e, "Couldn't write it out") }),
  );
}
