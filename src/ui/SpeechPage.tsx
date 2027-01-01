/* Settings > Speech: which engine turns sound into text. On your server (free, private) or a cloud
   service with your own key (faster; the audio goes to that service). */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { SpeechChange, SpeechConfig } from "../core/types";
import { toast } from "../state/actions";
import { reason } from "../state/groupActions";
import { Radio, SRow } from "./SRow";

export function SpeechPage() {
  const [conf, setConf] = useState<SpeechConfig | null>(null);
  const [url, setUrl] = useState(""), [model, setModel] = useState(""), [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const take = (c: SpeechConfig) => { setConf(c); setUrl(c.url); setModel(c.model); };
  useEffect(() => { getBackend().then(b => b.speechConfig()).then(take, e => toast(reason(e, "Couldn't load the speech settings"))); }, []);

  async function save(p: SpeechChange, done?: string): Promise<void> {
    setBusy(true);
    try { take(await (await getBackend()).setSpeechConfig(p)); if (done) toast(done); if (p.key) setKey(""); }
    catch (e) { toast(reason(e, "Couldn't save it")); }
    setBusy(false);
  }
  if (!conf) return <p className="sd">Loading…</p>;
  const changed = url.trim() !== conf.url || model.trim() !== conf.model;
  return (
    <>
      <p className="sd">Voice messages you get are written out as they arrive: tap the arrow on one to read it. Also used when you dictate a message.</p>
      <SRow icon="shield" t="On my server" d={conf.onServer ? "Free and private. The audio never leaves your server" : "Not installed on this server yet"}
        onClick={() => void save({ cloud: false })} right={<Radio on={!conf.cloud} />} />
      <SRow icon="cloud" t="Cloud service" d="Faster. The audio is sent to the service below, with your key"
        onClick={() => void save({ cloud: true })} right={<Radio on={conf.cloud} />} />
      {conf.cloud ? (
        <>
          <label className="lsname"><span>Address (any service with an OpenAI-style speech API)</span>
            <input value={url} onChange={e => setUrl(e.target.value)} autoComplete="off" spellCheck={false} aria-label="Service address" /></label>
          <label className="lsname"><span>Model</span>
            <input value={model} onChange={e => setModel(e.target.value)} autoComplete="off" spellCheck={false} aria-label="Speech model" /></label>
          {changed ? <button className="done lssave" disabled={busy} onClick={() => void save({ url: url.trim(), model: model.trim() }, "Saved")}>Save address and model</button> : null}
          <label className="lsname"><span>{conf.hasKey ? "Key saved. Paste a new one to replace it" : "Your key for this service"}</span>
            <input type="password" value={key} onChange={e => setKey(e.target.value)} autoComplete="off" placeholder="Paste the key" aria-label="Service key" /></label>
          {key.trim() ? <button className="done lssave" disabled={busy} onClick={() => void save({ key: key.trim() }, "Key saved")}>Save key</button> : null}
          {conf.hasKey ? <SRow icon="ban" t="Remove the key" onClick={() => void save({ removeKey: true }, "Key removed")} cls="danger" /> : null}
          <p className="sd">The default is Groq, which has a free plan. A changed address drops the saved key.</p>
        </>
      ) : null}
      <p className="sd">{conf.ready ? "Ready." : conf.cloud ? "Add a key to start." : "Speech is not set up on this server."}</p>
    </>
  );
}
