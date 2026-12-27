/* The words of a voice message, written out by the server's speech engine. Asked for by hand; they arrive while
   the server is still listening ("transcript" events) and are kept for the session here and for good there. */
import { useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { TranscriptEvent } from "../core/types";
import { reason } from "./groupActions";

/** `text` is what has been heard so far, also while busy and after a failure halfway; `as` is the language the owner picked. */
export interface VoiceText { open: boolean; s: "busy" | "ok" | "err"; text: string; lang: string; as?: string; why?: string }

let all: Record<string, VoiceText> = {};
const asked = new Map<string, number>(); // the latest request for each message; answers to older ones are dropped
const subs = new Set<() => void>();
const put = (id: string, v: VoiceText) => { all = { ...all, [id]: v }; subs.forEach(f => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function useVoiceText(msgId: string): VoiceText | undefined {
  return useSyncExternalStore(subscribe, () => all[msgId]);
}

/** Opens or closes the words; the first time (or after a failure) it asks the server for them. */
export function toggleVoiceText(chatId: string, msgId: string): void {
  const v = all[msgId];
  if (v && (v.open || v.s !== "err")) { put(msgId, { ...v, open: !v.open }); return; }
  hearVoice(chatId, msgId);
}

/** `as`: the language the owner says it is, when the server heard the wrong one. */
export function hearVoice(chatId: string, msgId: string, as?: string): void {
  const n = (asked.get(msgId) ?? 0) + 1;
  asked.set(msgId, n);
  put(msgId, { open: true, s: "busy", text: "", lang: as ?? "", as });
  const now = () => (asked.get(msgId) === n ? all[msgId] : undefined);
  getBackend().then(b => b.transcript(chatId, msgId, as)).then(
    h => { const v = now(); if (v) put(msgId, { ...v, s: "ok", text: h.text, lang: h.lang }); },
    e => { const v = now(); if (v && v.s === "busy") put(msgId, { ...v, s: "err", why: reason(e, "Couldn't write it out") }); },
  );
}

/** A live piece. Only for messages asked for here: another device may be the one reading along. */
export function voiceTextPiece(e: TranscriptEvent): void {
  const v = all[e.messageId];
  if (!v || v.s === "ok") return;
  put(e.messageId, { open: v.open, as: v.as, s: e.done ? "ok" : "busy", text: e.text, lang: e.lang });
}
