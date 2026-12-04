/* Full-screen lock shown while the app lock is engaged: PIN pad, fingerprint / face button, backoff line.
   Renders nothing when unlocked. Everything behind it is made inert while it is up. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { unlock, unlockWithBiometric, useLock } from "../state/lock";
import { Logo } from "./Logo";
import "../styles/lock.css";

const MAX_LEN = 8;
const MIN_LEN = 4;
const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

const FingerIcon = () => (
  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M6.5 7.5A7 7 0 0 1 19 11.5v1.5M5 11.5v1a12 12 0 0 0 1.2 5.2M9 20.5a12 12 0 0 1-1.5-6V12a4.5 4.5 0 0 1 9 0v1.5a16 16 0 0 1-.8 5M12 12v2.5a12 12 0 0 0 2 6.5M8.5 3.8A9.5 9.5 0 0 1 17.5 5" />
  </svg>
);
const BackIcon = () => (
  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 5H9l-6 7 6 7h12z" /><path d="M17 9.5l-5 5M12 9.5l5 5" />
  </svg>
);

/** Seconds left in the wrong-PIN wait, ticking once a second. */
function useWaitLeft(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [until]);
  return until > now ? Math.ceil((until - now) / 1000) : 0;
}

/** Makes every element outside `el` inert (no focus, no clicks, hidden from screen readers). */
function useInertOutside(el: HTMLElement | null): void {
  useLayoutEffect(() => {
    if (!el) return;
    const done: Element[] = [];
    for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
      for (const sib of Array.from(n.parentElement?.children ?? [])) {
        if (sib !== n && !sib.hasAttribute("inert")) { sib.setAttribute("inert", ""); done.push(sib); }
      }
    }
    return () => done.forEach(s => s.removeAttribute("inert"));
  }, [el]);
}

export function LockScreen() {
  const lock = useLock();
  if (!lock.enabled || !lock.locked) return null;
  return <LockPad bio={lock.bio && lock.bioAvailable} waitUntil={lock.waitUntil} />;
}

function LockPad({ bio, waitUntil }: { bio: boolean; waitUntil: number }) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const triedBio = useRef(false);
  const waitLeft = useWaitLeft(waitUntil);
  const blocked = busy || waitLeft > 0;
  useInertOutside(root);

  const tryBio = useCallback(async () => {
    if (!bio || busy) return;
    await unlockWithBiometric();
  }, [bio, busy]);

  /* Try fingerprint / face once when the lock appears (or when it becomes available). */
  useEffect(() => {
    if (!bio || triedBio.current) return;
    triedBio.current = true;
    void tryBio();
  }, [bio, tryBio]);

  useEffect(() => { root?.focus(); }, [root]);

  const submit = useCallback(async (value: string) => {
    if (blocked || value.length < MIN_LEN) return;
    setBusy(true);
    const e = await unlock(value);
    setBusy(false);
    if (e) { setErr(e); setPin(""); setShake(n => n + 1); }
  }, [blocked]);

  const press = useCallback((d: string) => {
    if (blocked || pin.length >= MAX_LEN) return;
    setErr("");
    const next = pin + d;
    setPin(next);
    if (next.length === MAX_LEN) void submit(next);
  }, [blocked, pin, submit]);
  const back = useCallback(() => { setErr(""); setPin(p => p.slice(0, -1)); }, []);

  /* Hardware keyboard: digits, Backspace, Enter. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); }
      else if (e.key === "Backspace") { e.preventDefault(); back(); }
      else if (e.key === "Enter") { e.preventDefault(); void submit(pin); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, back, submit, pin]);

  const line = waitLeft > 0 ? `Try again in ${waitLeft} s` : err;

  return (
    <div className="lock" role="dialog" aria-modal="true" aria-labelledby="lock-title" tabIndex={-1} ref={setRoot}>
      <div className="lock-top">
        <Logo size={56} cls="lock-logo" />
        <h2 id="lock-title">Enter your PIN</h2>
        <div key={shake} className={shake ? "lock-dots shake" : "lock-dots"} aria-label={`${pin.length} digits entered`} role="img">
          {Array.from({ length: Math.max(MIN_LEN, pin.length) }, (_, i) => <span key={i} className={i < pin.length ? "on" : ""} />)}
        </div>
        <p className="lock-err" role="alert" aria-live="assertive">{line}</p>
      </div>
      <div className="lock-pad">
        {DIGITS.map(d => <button key={d} className="lock-key" onClick={() => press(d)} disabled={blocked} aria-label={d}>{d}</button>)}
        {bio
          ? <button className="lock-key lock-ico" onClick={() => void tryBio()} disabled={busy} aria-label="Unlock with fingerprint or face"><FingerIcon /></button>
          : <span aria-hidden="true" />}
        <button className="lock-key" onClick={() => press("0")} disabled={blocked} aria-label="0">0</button>
        <button className="lock-key lock-ico" onClick={back} disabled={!pin.length} aria-label="Delete last digit"><BackIcon /></button>
      </div>
      <button className="lock-go" onClick={() => void submit(pin)} disabled={blocked || pin.length < MIN_LEN}>Unlock</button>
    </div>
  );
}
