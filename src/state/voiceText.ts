/* The words of a voice message, written out by the server's speech engine as the message arrives, so they usually
   come with it (`words`). When they are not there yet, opening them asks for them and they grow while the server
   is still listening ("transcript" events). */
import { useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import type { Heard, TranscriptEvent } from "../core/types";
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

/** Opens or closes the words: at once when they came with the message, else (or after a failure) by asking for them. */
export function toggleVoiceText(chatId: string, msgId: string, words?: Heard): void {
  const v = all[msgId];
  if (words && (!v || (v.s === "err" && !v.open))) { put(msgId, { open: true, s: "ok", ...words }); return; }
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

/** A live piece. For a message nobody opened here only the finished text matters: it is kept for the first tap. */
export function voiceTextPiece(e: TranscriptEvent): void {
  const v = all[e.messageId] ?? { open: false, s: "busy", text: "", lang: "" };
  if (v.s === "ok" ? !e.done : !e.done && !all[e.messageId]) return;
  put(e.messageId, { open: v.open, as: v.as, s: e.done ? "ok" : "busy", text: e.text, lang: e.lang });
}
