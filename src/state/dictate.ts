/* Dictation: you talk, clean text lands in the message field. The recording goes to your server, which
   writes it down and takes out the "um"s; nothing is kept. */
import { useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import { toast } from "./actions";
import { reason } from "./groupActions";
import { chatLang } from "./lang";
import { getState, setState } from "./store";
import type { ChatView } from "./store";

export type Dictation = "idle" | "rec" | "work";
const MAX_MS = 5 * 60 * 1000; // longer than this is a voice message, not a dictated line

let state: Dictation = "idle";
const subs = new Set<() => void>();
const set = (s: Dictation) => { state = s; subs.forEach(f => f()); };
export const useDictation = (): Dictation => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => state);

let rec: MediaRecorder | null = null, stream: MediaStream | null = null, chunks: Blob[] = [], keep = true, limit = 0, lang: string | undefined;

function release(): void {
  window.clearTimeout(limit);
  stream?.getTracks().forEach(t => t.stop());
  stream = null; rec = null;
}

async function finish(kind: string): Promise<void> {
  const audio = new Blob(chunks, { type: kind || "audio/webm" });
  chunks = [];
  release();
  if (!keep || !audio.size) { set("idle"); return; }
  set("work");
  try {
    const d = await (await getBackend()).dictate(audio, lang);
    const draft = getState().draft;
    setState({ draft: draft ? `${draft.replace(/\s+$/, "")} ${d.text}` : d.text });
    window.setTimeout(() => document.getElementById("msg")?.focus(), 0);
  } catch (e) { toast(reason(e, "Couldn't write that down. Try again")); }
  set("idle");
}

/** Starts listening. The chat's language helps the engine (a Hebrew chat is heard as Hebrew). */
export async function startDictation(c: ChatView): Promise<void> {
  if (state !== "idle") return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { toast("This device can't record sound here"); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch { toast("Allow the microphone for Quipu, then try again"); return; }
  lang = chatLang(c) ?? undefined;
  keep = true; chunks = [];
  const r = new MediaRecorder(stream);
  rec = r;
  r.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  r.onstop = () => void finish(r.mimeType);
  r.start();
  limit = window.setTimeout(stopDictation, MAX_MS);
  set("rec");
}

/** Done talking: the text is written into the field. */
export function stopDictation(): void { if (rec && rec.state !== "inactive") rec.stop(); }

/** Throws the recording away. */
export function cancelDictation(): void { keep = false; stopDictation(); }
