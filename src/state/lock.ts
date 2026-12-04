/* App lock: a PIN (PBKDF2-SHA256, salted) plus fingerprint / face unlock on phones. Off by default.
   Locks at start when on, and when the app comes back after being hidden for `after` minutes.
   Stored in localStorage (`quipu.lock`); wrong-PIN backoff survives a reload (`quipu.lock.tries`). */
import { useSyncExternalStore } from "react";

const KEY = "quipu.lock";
const TRIES_KEY = "quipu.lock.tries";
const ITER = 200_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;
const FREE_TRIES = 5;
const FIRST_WAIT_MS = 30_000;
const MAX_WAIT_MS = 60 * 60_000;
/** After a biometric prompt the system may report the page hidden/visible; ignore that briefly. */
const BIO_GRACE_MS = 1500;
export const AFTER_CHOICES = [0, 1, 5, 15, 60] as const;
const PIN_RE = /^\d{4,8}$/;

interface Stored { v: 1; salt: string; hash: string; iter: number; bio: boolean; after: number }
interface Tries { n: number; until: number }

export interface LockView {
  enabled: boolean;
  locked: boolean;
  bioAvailable: boolean;
  bio: boolean;
  after: number;
  /** Epoch ms until which PIN tries are refused (0 = none). */
  waitUntil: number;
}
/** null = success; otherwise a short message to show ("Wrong PIN", "Try again in 25 s"). */
export type LockResult = string | null;

/* ---------- Storage (every access may throw: private mode, blocked site data) ---------- */
function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function writeJson(key: string, v: unknown): boolean {
  try {
    if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v));
    return true;
  } catch { return false; }
}
function isStored(x: unknown): x is Stored {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return o.v === 1 && typeof o.salt === "string" && typeof o.hash === "string" && typeof o.iter === "number"
    && o.iter >= 1 && typeof o.bio === "boolean" && typeof o.after === "number" && o.after >= 0;
}
function loadTries(): Tries {
  const t = readJson(TRIES_KEY) as Partial<Tries> | null;
  const n = typeof t?.n === "number" && t.n >= 0 ? Math.floor(t.n) : 0;
  const until = typeof t?.until === "number" && t.until > 0 ? t.until : 0;
  return { n, until };
}

/* ---------- State ---------- */
let stored: Stored | null = (() => { const s = readJson(KEY); return isStored(s) ? s : null; })();
let tries: Tries = loadTries();
let locked = stored !== null;
let bioAvailable = false;
let hiddenAt = 0;
let bioBusyUntil = 0;
let view: LockView = makeView();
const subs = new Set<() => void>();

function makeView(): LockView {
  return {
    enabled: stored !== null, locked: stored !== null && locked, bioAvailable,
    bio: !!stored?.bio, after: stored?.after ?? 0, waitUntil: tries.until > Date.now() ? tries.until : 0,
  };
}
function emit(): void {
  view = makeView();
  subs.forEach(f => f());
}
function subscribe(f: () => void): () => void { subs.add(f); return () => { subs.delete(f); }; }

export function useLock(): LockView { return useSyncExternalStore(subscribe, () => view, () => view); }
export function getLock(): LockView { return view; }

/* ---------- Crypto ---------- */
const enc = new TextEncoder();
function toB64(b: Uint8Array): string { let s = ""; b.forEach(x => { s += String.fromCharCode(x); }); return btoa(s); }
function fromB64(s: string): Uint8Array {
  try { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); } catch { return new Uint8Array(0); }
}
function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("This page can't keep a PIN safely here (it needs https)");
  return s;
}
async function derive(pin: string, salt: Uint8Array, iter: number): Promise<Uint8Array> {
  const key = await subtle().importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: iter }, key, HASH_BITS);
  return new Uint8Array(bits);
}
/** Compares every byte, so the time taken does not depend on where the first difference is. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
async function makeRecord(pin: string, keep?: Stored | null): Promise<Stored> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(pin, salt, ITER);
  return { v: 1, salt: toB64(salt), hash: toB64(hash), iter: ITER, bio: keep?.bio ?? false, after: keep?.after ?? 0 };
}

/* ---------- Wrong-PIN backoff ---------- */
function waitMessage(until: number): string {
  return `Try again in ${Math.max(1, Math.ceil((until - Date.now()) / 1000))} s`;
}
function recordFailure(): void {
  const n = tries.n + 1;
  const extra = n - FREE_TRIES;
  const until = extra >= 0 ? Date.now() + Math.min(FIRST_WAIT_MS * 2 ** extra, MAX_WAIT_MS) : 0;
  tries = { n, until };
  writeJson(TRIES_KEY, tries);
}
function clearFailures(): void {
  tries = { n: 0, until: 0 };
  writeJson(TRIES_KEY, null);
}
/** Checks a PIN against the stored one, honouring the backoff. Counts a wrong PIN. */
async function check(pin: string): Promise<LockResult> {
  if (!stored) return "App lock is off";
  if (tries.until > Date.now()) return waitMessage(tries.until);
  if (!PIN_RE.test(pin)) { recordFailure(); emit(); return tries.until ? waitMessage(tries.until) : "Wrong PIN"; }
  let ok = false;
  try { ok = sameBytes(await derive(pin, fromB64(stored.salt), stored.iter), fromB64(stored.hash)); }
  catch (e) { return e instanceof Error ? e.message : "Couldn't check the PIN"; }
  if (ok) { clearFailures(); return null; }
  recordFailure();
  emit();
  return tries.until ? waitMessage(tries.until) : "Wrong PIN";
}
function save(next: Stored | null): LockResult {
  if (!writeJson(KEY, next)) return "Couldn't save on this device";
  stored = next;
  return null;
}

/* ---------- Actions ---------- */
export function isValidPin(pin: string): boolean { return PIN_RE.test(pin); }

/** Turns the lock on with a new PIN. Use changePin when it is already on. */
export async function setPin(pin: string): Promise<LockResult> {
  if (stored) return "App lock is already on";
  if (!isValidPin(pin)) return "Use 4 to 8 digits";
  let rec: Stored;
  try { rec = await makeRecord(pin); } catch (e) { return e instanceof Error ? e.message : "Couldn't set the PIN"; }
  const err = save(rec);
  if (!err) { locked = false; clearFailures(); }
  emit();
  return err;
}

export async function unlock(pin: string): Promise<LockResult> {
  const err = await check(pin);
  if (!err) locked = false;
  emit();
  return err;
}

export async function unlockWithBiometric(): Promise<boolean> {
  if (!stored?.bio || !bioAvailable) return false;
  const bio = await loadBio();
  if (!bio) return false;
  bioBusyUntil = Number.POSITIVE_INFINITY;
  try {
    await bio.authenticate("Unlock Quipu", { allowDeviceCredential: false, title: "Unlock Quipu", cancelTitle: "Use PIN" });
    locked = false;
    clearFailures();
    return true;
  } catch {
    return false;
  } finally {
    bioBusyUntil = Date.now() + BIO_GRACE_MS;
    emit();
  }
}

export async function disable(currentPin: string): Promise<LockResult> {
  const err = await check(currentPin);
  if (err) return err;
  const saveErr = save(null);
  if (!saveErr) { locked = false; clearFailures(); }
  emit();
  return saveErr;
}

export async function changePin(oldPin: string, newPin: string): Promise<LockResult> {
  if (!isValidPin(newPin)) return "Use 4 to 8 digits";
  const err = await check(oldPin);
  if (err) return err;
  let rec: Stored;
  try { rec = await makeRecord(newPin, stored); } catch (e) { return e instanceof Error ? e.message : "Couldn't set the PIN"; }
  const saveErr = save(rec);
  emit();
  return saveErr;
}

export function setBio(on: boolean): LockResult {
  if (!stored) return "App lock is off";
  if (on && !bioAvailable) return "Fingerprint or face unlock isn't available here";
  const err = save({ ...stored, bio: on });
  emit();
  return err;
}

export function setAfter(min: number): LockResult {
  if (!stored) return "App lock is off";
  if (!Number.isFinite(min) || min < 0) return "Pick a time";
  const err = save({ ...stored, after: Math.floor(min) });
  emit();
  return err;
}

export function lockNow(): void {
  if (!stored || locked) return;
  locked = true;
  emit();
}

/* ---------- Biometrics (Tauri plugin, phones only) ---------- */
type BioModule = typeof import("@tauri-apps/plugin-biometric");
let bioMod: Promise<BioModule | null> | null = null;
function isTauriPhone(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
    && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}
function loadBio(): Promise<BioModule | null> {
  if (!isTauriPhone()) return Promise.resolve(null);
  bioMod ??= import("@tauri-apps/plugin-biometric").catch(() => null);
  return bioMod;
}
async function probeBio(): Promise<void> {
  const bio = await loadBio();
  if (!bio) return;
  try { bioAvailable = (await bio.checkStatus()).isAvailable; } catch { bioAvailable = false; }
  emit();
}

/* ---------- Lock when the app comes back after being hidden ---------- */
function onVisibility(): void {
  if (!stored || Date.now() < bioBusyUntil) return;
  if (document.visibilityState === "hidden") {
    hiddenAt = Date.now();
    // "Immediately": lock on the way out, so the app switcher preview does not show chats.
    if (stored.after === 0) lockNow();
    return;
  }
  if (hiddenAt && Date.now() - hiddenAt >= stored.after * 60_000) lockNow();
  hiddenAt = 0;
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", onVisibility);
  void probeBio();
}
