/* The form that points this device at a Quipu server: its address and its key. Used on first run (the connect
   screen) and in Settings > Server. It checks the server answers before anything is saved. */
import { useState } from "react";
import type { FormEvent } from "react";
import { saveConn, testConn, tidyUrl } from "../core/conn";
import "../styles/setup.css";

export function ServerForm({ url = "", cta, onSaved }: { url?: string; cta: string; onSaved: () => void }) {
  const [addr, setAddr] = useState(url);
  const [key, setKey] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const clean = tidyUrl(addr);
    if (!clean) { setErr("Type your server's address, for example quipu.example.net:8445"); return; }
    if (!key.trim()) { setErr("Paste the key your server printed when it was set up"); return; }
    setBusy(true);
    setErr("");
    const conn = { url: clean, token: key.trim() };
    const wrong = await testConn(conn);
    setBusy(false);
    if (wrong) { setErr(wrong); return; }
    saveConn(conn);
    onSaved();
  }
  return (
    <form className="srv" onSubmit={e => void submit(e)}>
      <label className="lsname su-name"><span>Server address</span>
        <input value={addr} onChange={e => setAddr(e.target.value)} placeholder="quipu.example.net:8445" inputMode="url"
          autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="url" /></label>
      <label className="lsname su-name"><span>Key</span>
        <input value={key} onChange={e => setKey(e.target.value)} type="password" placeholder="The key from your server" autoComplete="off" spellCheck={false} />
        <small>Both stay on this device. They are sent only to your server.</small></label>
      {err ? <p className="srv-err" role="alert">{err}</p> : null}
      <button className="su-next" disabled={busy} aria-busy={busy}>{busy ? "Checking…" : cta}</button>
    </form>
  );
}

/** First run without a server: connect to yours, or look around with sample data. */
export function ServerGate({ onDone, onDemo }: { onDone: () => void; onDemo: () => void }) {
  return (
    <div className="setup" role="dialog" aria-modal="true" aria-labelledby="srv-title">
      <div className="su-card">
        <h1 id="srv-title">Connect to your server</h1>
        <p className="su-note">Quipu runs on your own server. Type where it is and its key. There is no account and nothing is stored anywhere else.</p>
        <div className="su-body"><ServerForm cta="Connect" onSaved={onDone} /></div>
        <footer className="su-foot"><span /><button className="su-back" onClick={onDemo}>Look around with sample data</button></footer>
      </div>
    </div>
  );
}
