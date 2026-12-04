/* Settings > AI: which model answers Ask AI. Ollama on this computer, or any model API (key kept on the server). */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import { loadAiConfig, saveAiConfig } from "../state/aiActions";
import { closeSheet, openPage, toast } from "../state/actions";
import { reason } from "../state/groupActions";
import { useStore } from "../state/store";
import type { AiConfig } from "../core/types";
import { Radio, SRow } from "./SRow";

const MAX_KEY = 400;
const MAX_MODEL = 120;
const MAX_URL = 300;
/* How far back AI reads (days, 0 = everything) and how much it reads per question. */
const RANGES: [number, string][] = [[1, "Today"], [7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [365, "Last year"], [0, "Everything"]];
const SIZES: [AiConfig["size"], string][] = [["small", "Small"], ["medium", "Medium"], ["large", "Large"]];

export function AiSheet() {
  const { aiConf } = useStore();
  const [prov, setProv] = useState("");
  const [url, setUrl] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [days, setDays] = useState(30);
  const [size, setSize] = useState<AiConfig["size"]>("medium");
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => { void loadAiConfig(true); }, []);
  useEffect(() => {
    if (!aiConf) return;
    setProv(aiConf.provider); setUrl(aiConf.url); setModel(aiConf.model); setKey(""); setModels(null);
    setDays(aiConf.days ?? 30); setSize(aiConf.size ?? "medium");
  }, [aiConf]);
  if (!aiConf) return <><h3>AI</h3><p className="emnote">Loading…</p></>;

  const p = aiConf.providers.find(x => x.id === prov) ?? aiConf.providers[0];
  const saved = prov === aiConf.provider && url === aiConf.url;
  const pick = (id: string) => {
    const n = aiConf.providers.find(x => x.id === id);
    if (!n) return;
    const back = id === aiConf.provider;
    setProv(id); setUrl(back ? aiConf.url : n.url); setModel(back ? aiConf.model : n.model); setKey(""); setModels(null); setErr("");
  };
  const keyNeeded = p.key && !(saved && aiConf.hasKey) && !key.trim();
  const changed = !saved || model.trim() !== aiConf.model || !!key.trim() || days !== aiConf.days || size !== aiConf.size;

  const save = async () => {
    setBusy(true); setErr("");
    const e = await saveAiConfig({ provider: prov, url: url.trim() || undefined, model: model.trim(), key: key.trim() || undefined, days, size });
    setBusy(false);
    if (e) setErr(e); else { toast(`Ask AI now uses ${p.id === "custom" ? "your address" : p.name}`); closeSheet(); }
  };
  /* The list comes from the saved provider, so it only shows once this choice is saved. */
  const loadModels = async () => {
    setErr(""); setModels(null);
    try { setModels(await (await getBackend()).aiModels()); } catch (e) { setErr(reason(e, "Couldn't load the models")); }
  };

  return (
    <>
      <h3>AI</h3>
      <p className="emnote">Which model answers Ask AI.</p>
      <div className="sec">Provider</div>
      {aiConf.providers.map(x => (
        <SRow key={x.id} icon={x.id === "ollama" ? "wand" : "link"} t={x.name} onClick={() => pick(x.id)} right={<Radio on={x.id === prov} />} />
      ))}
      {prov === "custom" || prov === "ollama" ? (
        <label className="lsname"><span>Address</span>
          <input value={url} maxLength={MAX_URL} onChange={e => setUrl(e.target.value)} placeholder="https://…/v1" aria-label="Address" spellCheck={false} /></label>
      ) : null}
      {prov === "ollama" ? null : saved ? (
        <SRow icon="key" t="API key" d={aiConf.hasKey ? "Saved. Replace or remove it in Keys" : "Not set. Add it in Keys"} onClick={() => openPage("keys")} />
      ) : (
        /* A new provider needs its key now: the server never sends a key to a host it wasn't saved for. */
        <label className="lsname"><span>API key</span>
          <input type="password" value={key} maxLength={MAX_KEY} onChange={e => setKey(e.target.value)} autoComplete="off" spellCheck={false}
            placeholder={p.key ? "Paste your key" : "Optional"} aria-label="API key" /></label>
      )}
      <label className="lsname"><span>Model</span>
        <input value={model} maxLength={MAX_MODEL} onChange={e => setModel(e.target.value)} placeholder="Model name" aria-label="Model" spellCheck={false} /></label>
      {saved ? <button className="myph-rm" onClick={() => void loadModels()}>Show available models</button> : null}
      {models ? (models.length
        ? <>{models.map(m => <SRow key={m} icon="wand" t={m} onClick={() => setModel(m)} right={<Radio on={m === model} />} />)}</>
        : <p className="emnote">{aiConf.name} lists no models.</p>) : null}
      <div className="sec">How far back AI reads</div>
      {RANGES.map(([d, t]) => (
        <SRow key={d} icon="clock" t={t} onClick={() => setDays(d)} right={<Radio on={d === days} />} />
      ))}
      <div className="sec">How much it reads per question</div>
      {SIZES.map(([z, t]) => (
        <SRow key={z} icon="chats" t={t} onClick={() => setSize(z)} right={<Radio on={z === size} />} />
      ))}
      <p className="emnote">Larger reads more messages but is slower and costs more on paid providers. With Ollama on this computer it stays small.</p>
      {err ? <p className="emnote ask-err" role="alert">{err}</p> : null}
      <button className="done lssave" onClick={() => void save()} disabled={busy || !changed || !model.trim() || keyNeeded}>Save</button>
      <p className="emnote">{prov === "ollama"
        ? "Runs on this computer. Your messages stay here."
        : "For each question, the messages that fit it are sent to this provider. Chats with AI off are never sent. The key stays on your server."}</p>
    </>
  );
}
