/* Link a messenger account through its bridge. WhatsApp: a QR to scan with the phone. Instagram and Telegram: pick
   how to sign in, then fill in what the bridge asks for (a QR, username and password, a phone number, a code, cookies).
   What the owner types goes only to their own server, which hands it to the bridge. */
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { parseCookies } from "../core/cookies";
import type { LoginField, LoginStep, Platform } from "../core/types";
import { toast } from "../state/actions";
import { cancelConnect, connectError, refreshBridges, startConnect, submitConnect, waitConnect } from "../state/connect";
import { PF } from "./Icons";

interface Method { flow: string; t: string; d: string }
/** Apps with more than one way in. The rest start the bridge's usual login (WhatsApp: the QR). */
const METHODS: Partial<Record<Platform, Method[]>> = {
  ig: [
    { flow: "instagram-password", t: "Username and password", d: "Instagram may send you a code to type in" },
    { flow: "instagram", t: "Cookies from a browser", d: "If the password way gets blocked. Needs a computer" },
  ],
  tg: [
    { flow: "qr", t: "Scan a QR code", d: "In Telegram on your phone: Settings, Devices, Link Desktop Device" },
    { flow: "phone", t: "Phone number", d: "Telegram sends a code to your Telegram app, then asks your password if you set one" },
  ],
  dc: [
    { flow: "qr", t: "Scan a QR code", d: "With the Discord app on your phone" },
    { flow: "machine", t: "Email and password", d: "Discord may then ask for a code from your authenticator app or a text" },
  ],
};

/** Where each app keeps its QR scanner. */
const QR_STEPS: Partial<Record<Platform, string>> = {
  wa: "Go to Settings, then Linked devices, then Link a device",
  tg: "Go to Settings, then Devices, then Link Desktop Device",
  dc: "Tap your photo, then Scan QR Code",
};

export function Connect({ pf, onClose }: { pf: Platform; onClose: () => void }) {
  const methods = METHODS[pf];
  const [flow, setFlow] = useState<string | undefined>(undefined);
  if (methods && !flow) {
    return (
      <div className="qrbox" role="group" aria-label={`How to sign in to ${PF[pf].name}`}>
        <div className="lform">
          {methods.map(m => (
            <button key={m.flow} className="srow lpick" onClick={() => setFlow(m.flow)}>
              <span><div className="t">{m.t}</div><div className="d">{m.d}</div></span>
            </button>
          ))}
        </div>
        <div className="qrrow"><button className="mini press" onClick={onClose}>Cancel</button></div>
      </div>
    );
  }
  return <Login pf={pf} flow={flow} onClose={onClose} />;
}

function Login({ pf, flow, onClose }: { pf: Platform; flow?: string; onClose: () => void }) {
  const [step, setStep] = useState<LoginStep | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(true);
  const loginId = useRef<string | null>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });

  /** Follows the login until it needs the owner (a form) or ends. QR steps are waited on in a loop. */
  async function run(next: Promise<LoginStep>) {
    try {
      let s = await next;
      loginId.current = s.id;
      while (live.current && s.qr && !s.done) {
        setStep(s);
        s = await waitConnect(pf, s.id, s.step); // returns when scanned, or with the next QR
      }
      if (!live.current) return;
      if (!s.done) { setStep(s); return; }
      loginId.current = null;
      await refreshBridges();
      toast(`${PF[pf].name} connected. Your chats arrive over the next minutes`);
      close.current();
    } catch (e) {
      if (live.current) { loginId.current = null; setErr(connectError(e)); }
    }
  }

  useEffect(() => {
    live.current = true;
    void run(startConnect(pf, flow));
    return () => { live.current = false; if (loginId.current) void cancelConnect(pf, loginId.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one login per attempt
  }, [pf, flow, attempt]);

  async function answer(values: Record<string, string>) {
    if (!step) return;
    setBusy(true);
    await run(submitConnect(pf, step, values));
    if (live.current) setBusy(false);
  }
  const retry = () => { setErr(null); setStep(null); setBusy(false); setAttempt(a => a + 1); };
  const name = PF[pf].name;

  return (
    <div className="qrbox" role="group" aria-label={`Link ${name}`}>
      {err ? <p className="qrmsg lerr" role="alert">{err}</p>
        : step?.qr ? <img className="qr" src={`data:image/svg+xml;utf8,${encodeURIComponent(step.qr)}`} width={240} height={240}
            alt={`QR code to link ${name}`} />
        : step?.kind === "cookies" ? <CookieForm step={step} busy={busy} onSubmit={answer} />
        : step?.kind === "input" ? <InputForm step={step} busy={busy} onSubmit={answer} />
        : <p className="qrmsg">{busy ? "Checking…" : "Asking your server…"}</p>}
      {step?.qr && !err ? (
        <ol>
          <li>Open {name} on your phone</li>
          <li>{QR_STEPS[pf] ?? "Find where it links a new device"}</li>
          <li>Point your phone at this code</li>
        </ol>
      ) : null}
      <div className="qrrow">
        {err ? <button className="mini press" onClick={retry}>Try again</button> : null}
        <button className="mini press" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

type FormProps = { step: LoginStep; busy: boolean; onSubmit: (values: Record<string, string>) => void };

const INPUT_TYPE: Record<string, string> = { password: "password", email: "email", phone_number: "tel" };
const AUTOCOMPLETE: Record<string, string> = {
  username: "username", password: "current-password", email: "email", phone_number: "tel", "2fa_code": "one-time-code",
};

function InputForm({ step, busy, onSubmit }: FormProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const set = (id: string, v: string) => setValues(old => ({ ...old, [id]: v }));
  const fields = step.fields ?? [];
  const ready = fields.every(f => !f.required || (values[f.id] ?? "").trim());
  const submit = (e: FormEvent) => { e.preventDefault(); if (ready && !busy) onSubmit(values); };
  return (
    <form className="lform" onSubmit={submit}>
      {step.text ? <p className="lnote">{step.text}</p> : null}
      {fields.map((f, i) => <Field key={f.id} f={f} value={values[f.id] ?? ""} first={i === 0} onChange={v => set(f.id, v)} />)}
      <button className="lsend press" disabled={!ready || busy}>{busy ? "Checking…" : "Continue"}</button>
    </form>
  );
}

function Field({ f, value, first, onChange }: { f: LoginField; value: string; first: boolean; onChange: (v: string) => void }) {
  const code = f.kind === "2fa_code" || f.kind === "captcha_code";
  return (
    <label className="lfield">
      <span>{f.name}</span>
      {f.kind === "select" && f.options?.length
        ? <select value={value} onChange={e => onChange(e.target.value)}>
            <option value="" disabled>Choose…</option>
            {f.options.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        : <input value={value} onChange={e => onChange(e.target.value)} autoFocus={first}
            type={INPUT_TYPE[f.kind] ?? "text"} autoComplete={AUTOCOMPLETE[f.kind] ?? "off"}
            inputMode={code ? "numeric" : undefined} autoCapitalize="off" spellCheck={false} />}
      {f.about ? <small>{f.about}</small> : null}
    </label>
  );
}

function CookieForm({ step, busy, onSubmit }: FormProps) {
  const [text, setText] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const fields = step.fields ?? [];
  const site = step.site ? new URL(step.site).host : "the site";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const values = parseCookies(text, fields.map(f => f.id));
    const lacks = fields.filter(f => f.required && !values[f.id]).map(f => f.name);
    setMissing(lacks);
    if (!lacks.length && !busy) onSubmit(values);
  };
  return (
    <form className="lform" onSubmit={submit}>
      <ol className="lnote">
        <li>On a computer, sign in at {site}</li>
        <li>Press F12, open Network, reload, right-click the first request and choose Copy as cURL</li>
        <li>Paste it here</li>
      </ol>
      <label className="lfield"><span>Cookies</span>
        <textarea value={text} onChange={e => setText(e.target.value)} spellCheck={false} autoComplete="off"
          placeholder="curl 'https://www.instagram.com/' … or sessionid=…; csrftoken=…" /></label>
      {missing.length ? <p className="lerr" role="alert">Missing {missing.join(", ")}. Copy them again while signed in</p> : null}
      <button className="lsend press" disabled={!text.trim() || busy}>{busy ? "Checking…" : "Continue"}</button>
    </form>
  );
}
