/* Recording a voice message. Hold the microphone and let go to send; slide left to throw it away; slide up to lock it,
   then pause, listen, go on, delete or send. One recording at a time: leaving its chat pauses it, and it waits there.
   The recorder is only stopped once the message is out, so a failed send loses nothing and can even be continued. */
import { useSyncExternalStore } from "react";
import { getBackend } from "../core/backend";
import { decodeSound, shape } from "../ui/audioWave";
import { toast } from "./actions";
import { append } from "./attachActions";
import { reason } from "./groupActions";
import { giveBackReply, takeReply } from "./msgActions";
import { updateChat } from "./store";
import type { ChatView } from "./store";

/** hold: the finger is down. locked: recording hands-free. bin: just thrown away by sliding (the bin shows for a moment). */
export type RecPhase = "idle" | "hold" | "locked" | "paused" | "sending" | "bin";

const MIN_MS = 700;               // shorter is a slip of the finger
const MAX_MS = 15 * 60 * 1000;
const TICK_MS = 80;               // one bar of the live waveform
const TAIL_MS = 150;              // keeps the end of the last word when Send comes right after it
const BIN_MS = 900;
const SENT_BARS = 64;
const LOUD = 0.25;                // RMS that fills the waveform's height

interface Take { rec: MediaRecorder; stream: MediaStream; ctx: AudioContext; mic: AnalyserNode; chunks: Blob[]; levels: number[]; ms: number; since: number }

let phase: RecPhase = "idle", chat: ChatView | null = null, take: Take | null = null;
let ticker = 0, beat = 0, attempt = 0;
const subs = new Set<() => void>();
const tell = () => { beat++; subs.forEach(f => f()); };
const set = (p: RecPhase) => { phase = p; tell(); };
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const recPhase = (): RecPhase => phase;
/** What this chat's message box shows. Changes only with the phase, not while the clock runs. */
export const useRecPhase = (chatId: string): RecPhase => useSyncExternalStore(sub, () => (chat?.id === chatId ? phase : "idle"));
/** The running recording: its length and loudness so far (0..1, oldest first). Redraws with every bar. */
export function useRecLive(): { ms: number; levels: number[] } {
  useSyncExternalStore(sub, () => beat);
  return { ms: length(), levels: take?.levels ?? [] };
}

const length = () => (take ? take.ms + (take.since ? performance.now() - take.since : 0) : 0);

function dispose(): void {
  attempt++;
  window.clearInterval(ticker);
  document.removeEventListener("visibilitychange", onHide);
  const t = take;
  take = null;
  if (!t) return;
  t.rec.ondataavailable = null;
  if (t.rec.state !== "inactive") t.rec.stop();
  t.stream.getTracks().forEach(x => x.stop());
  void t.ctx.close();
}

/** How loud the microphone is right now, 0..1. */
function loudness(mic: AnalyserNode): number {
  const wave = new Float32Array(mic.fftSize);
  mic.getFloatTimeDomainData(wave);
  return Math.min(1, Math.sqrt(Math.sqrt(wave.reduce((a, v) => a + v * v, 0) / wave.length) / LOUD));
}

function onTick(): void {
  if (!take?.since) return;
  take.levels.push(loudness(take.mic));
  if (length() >= MAX_MS) { pauseRec(); toast("15 minutes is the longest voice message. Send it or delete it"); return; }
  tell();
}

/** The app went to the background: stop listening, keep what there is. */
const onHide = () => { if (document.hidden) interruptRec(); };

export async function startRec(c: ChatView): Promise<void> {
  if (phase !== "idle" && phase !== "bin") {
    if (chat && chat.id !== c.id) toast(`Send or delete your voice message to ${chat.name} first`);
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { toast("This device can't record sound here"); return; }
  document.querySelectorAll<HTMLMediaElement>("audio,video").forEach(m => m.pause()); // or it ends up in the recording
  chat = c;
  set("hold");
  const mine = ++attempt;
  document.addEventListener("visibilitychange", onHide);
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    if (mine === attempt) { dispose(); set("idle"); toast("Allow the microphone for Quipu, then try again"); }
    return;
  }
  if (mine !== attempt) { stream.getTracks().forEach(t => t.stop()); return; } // let go before the microphone was on
  try {
    const rec = new MediaRecorder(stream, { audioBitsPerSecond: 48_000 });
    const ctx = new AudioContext(), mic = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(mic);
    void ctx.resume();
    const t: Take = { rec, stream, ctx, mic, chunks: [], levels: [], ms: 0, since: performance.now() };
    rec.ondataavailable = e => { if (e.data.size) t.chunks.push(e.data); };
    stream.getTracks().forEach(x => { x.onended = interruptRec; }); // the microphone was unplugged or taken by a call
    rec.start();
    take = t;
  } catch {
    stream.getTracks().forEach(t => t.stop());
    dispose(); set("idle"); toast("Couldn't start recording. Try again");
    return;
  }
  ticker = window.setInterval(onTick, TICK_MS);
  navigator.vibrate?.(15); // recording has really begun
  tell();
}

export function lockRec(): void { if (phase === "hold") set("locked"); }

/** The finger left the button: send, unless it was only a slip. */
export function releaseRec(): void {
  if (phase !== "hold") return;
  if (length() < MIN_MS) { discardRec(); toast("Hold to record, let go to send"); return; }
  void sendRec();
}

/** Something else took over (a call, another app, another chat): never send by accident, never lose it. */
export function interruptRec(): void {
  if (phase !== "hold" && phase !== "locked") return;
  if (length() < MIN_MS) discardRec(); else pauseRec();
}
export const leaveRec = (chatId: string) => { if (chat?.id === chatId) interruptRec(); };

function halt(): void {
  if (!take?.since) return;
  take.ms = length();
  take.since = 0;
  if (take.rec.state === "recording") take.rec.pause();
}
export function pauseRec(): void { if (!take) { discardRec(); return; } halt(); set("paused"); }

export function resumeRec(): void {
  if (phase !== "paused" || !take) return;
  if (take.rec.state !== "paused" || take.stream.getTracks().some(t => t.readyState === "ended")) { toast("The microphone was turned off. Send this part or delete it"); return; }
  if (take.ms >= MAX_MS) { toast("15 minutes is the longest voice message"); return; }
  take.rec.resume();
  take.since = performance.now();
  set("locked");
}

export function discardRec(bin = false): void {
  dispose();
  set(bin ? "bin" : "idle");
  if (bin) window.setTimeout(() => { if (phase === "bin") set("idle"); }, BIN_MS);
}

/** Everything recorded so far. */
export async function recSound(): Promise<Blob | null> {
  const t = take;
  if (!t) return null;
  if (t.rec.state !== "inactive") {
    await new Promise<void>(done => {
      t.rec.addEventListener("dataavailable", () => done(), { once: true });
      t.rec.requestData();
    });
  }
  return new Blob(t.chunks, { type: t.rec.mimeType || "audio/webm" });
}

/** A loudness list as `n` bars: the loudest moment of each stretch. */
export function squeeze(levels: number[], n: number): number[] {
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor((i * levels.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * levels.length) / n));
    return Math.max(0, ...levels.slice(a, b));
  });
}

export async function sendRec(): Promise<void> {
  const t = take, c = chat;
  if (!t || !c || phase === "sending") return;
  const running = !!t.since;
  set("sending");
  if (running) await new Promise(r => window.setTimeout(r, TAIL_MS));
  halt();
  const replyTo = takeReply(c.id);
  try {
    const sound = await recSound();
    if (!sound?.size) throw new Error("empty");
    const wave = await sound.arrayBuffer().then(decodeSound).then(b => shape(b, SENT_BARS)).catch(() => squeeze(t.levels, SENT_BARS));
    const m = await (await getBackend()).sendVoice(c.id, sound, { wave, dur: Math.round(t.ms), pf: c.cur || c.pf, replyTo });
    dispose();
    set("idle");
    updateChat(c.id, x => append(x, m));
  } catch (e) {
    giveBackReply(c.id, replyTo);
    set("paused");
    toast(reason(e, "Couldn't send the voice message. It's still here, try again"));
  }
}
