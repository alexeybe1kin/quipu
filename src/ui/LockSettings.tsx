/* Settings > App lock (page body only): turn the lock on with a PIN, fingerprint / face, lock delay,
   change PIN, lock now. PIN entry is inline. */
import { useState } from "react";
import type { FormEvent } from "react";
import { AFTER_CHOICES, changePin, disable, isValidPin, lockNow, setAfter, setBio, setPin, useLock } from "../state/lock";
import type { LockResult } from "../state/lock";
import { Radio, SRow, Toggle } from "./SRow";
import "../styles/lock.css";

type Flow = "on" | "off" | "change";
interface Step { label: string; key: "old" | "a" | "b" }

const STEPS: Record<Flow, Step[]> = {
  on: [{ label: "Choose a PIN (4 to 8 digits)", key: "a" }, { label: "Enter it again", key: "b" }],
  off: [{ label: "Current PIN", key: "old" }],
  change: [{ label: "Current PIN", key: "old" }, { label: "New PIN (4 to 8 digits)", key: "a" }, { label: "Enter it again", key: "b" }],
};
const AFTER_LABEL: Record<number, string> = { 0: "Immediately", 1: "1 minute", 5: "5 minutes", 15: "15 minutes", 60: "1 hour" };

export function LockSettings() {
  const lock = useLock();
  const [flow, setFlow] = useState<Flow | null>(null);
  const [step, setStep] = useState(0);
  const [vals, setVals] = useState({ old: "", a: "", b: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const start = (f: Flow) => { setFlow(f); setStep(0); setVals({ old: "", a: "", b: "" }); setErr(""); };
  const cancel = () => { setFlow(null); setErr(""); };
  const show = (e: LockResult) => { if (e) setErr(e); };

  const finish = async () => {
    setBusy(true);
    const e = flow === "on" ? await setPin(vals.a)
      : flow === "off" ? await disable(vals.old)
      : await changePin(vals.old, vals.a);
    setBusy(false);
    if (!e) { setFlow(null); return; }
    setErr(e);
    // A wrong current PIN sends the walk-through back to the start; a bad new PIN back to choosing it.
    const backTo = flow === "on" ? 0 : (isValidPin(vals.a) || flow === "off" ? 0 : 1);
    setStep(backTo);
    setVals(v => backTo === 0 ? { old: "", a: "", b: "" } : { ...v, a: "", b: "" });
  };

  const next = (ev: FormEvent) => {
    ev.preventDefault();
    if (!flow || busy) return;
    const cur = STEPS[flow][step];
    if (cur.key === "a" && !isValidPin(vals.a)) { setErr("Use 4 to 8 digits"); return; }
    if (cur.key === "b" && vals.b !== vals.a) {
      setErr("The PINs don't match. Choose it again.");
      setVals(v => ({ ...v, a: "", b: "" }));
      setStep(STEPS[flow].findIndex(s => s.key === "a"));
      return;
    }
    setErr("");
    if (step + 1 < STEPS[flow].length) { setStep(step + 1); return; }
    void finish();
  };

  const field = flow ? STEPS[flow][step] : null;
  const value = field ? vals[field.key] : "";
  const editor = flow && field ? (
    <form onSubmit={next}>
      <label className="lsname"><span>{field.label}</span>
        <input key={`${flow}-${step}`} type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="off" autoFocus
          maxLength={8} value={value} aria-label={field.label}
          onChange={e => setVals(v => ({ ...v, [field.key]: e.target.value.replace(/\D/g, "").slice(0, 8) }))} /></label>
      {err ? <p className="emnote err" role="alert">{err}</p> : null}
      <div className="lockset-acts">
        <button type="button" className="ghost" onClick={cancel}>Cancel</button>
        <button type="submit" disabled={busy || value.length < 4}>
          {step + 1 < STEPS[flow].length ? "Next" : flow === "off" ? "Turn off" : "Save"}</button>
      </div>
    </form>
  ) : null;

  return (
    <div className="lockset">
      <SRow icon="key" t="Lock Quipu" d={lock.enabled ? "A PIN is needed to open the app" : "Ask for a PIN when the app opens"}
        onClick={() => (flow === "on" || flow === "off" ? cancel() : start(lock.enabled ? "off" : "on"))}
        right={<Toggle on={lock.enabled} />} />
      {flow === "on" || flow === "off" ? editor : null}
      {!flow && err ? <p className="emnote err" role="alert">{err}</p> : null}
      {lock.enabled ? (
        <>
          {lock.bioAvailable ? (
            <SRow icon="user" t="Unlock with fingerprint or face" onClick={() => { setErr(""); show(setBio(!lock.bio)); }}
              right={<Toggle on={lock.bio} />} />
          ) : null}
          <div className="sec">Lock after</div>
          {AFTER_CHOICES.map(m => (
            <SRow key={m} icon="clock" t={AFTER_LABEL[m]} onClick={() => { setErr(""); show(setAfter(m)); }} right={<Radio on={lock.after === m} />} />
          ))}
          <div className="sec">PIN</div>
          <SRow icon="pencil" t="Change PIN" onClick={() => (flow === "change" ? cancel() : start("change"))} />
          {flow === "change" ? editor : null}
          <SRow icon="eyeoff" t="Lock now" onClick={lockNow} />
        </>
      ) : null}
    </div>
  );
}
