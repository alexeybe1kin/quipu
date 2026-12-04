/* Settings > Keys: every key Quipu keeps on the server, grouped by what it turns on: the AI provider's key first, then
   Google Vision, GIPHY and Telegram. Each key is a card with its state (Saved / From the server file / Not set) and
   Add, Replace or Remove; Add and Replace open an editor in place. A saved value never comes back to the app. */
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { getBackend } from "../core/backend";
import type { KeyInfo } from "../core/types";
import { openPage, toast } from "../state/actions";
import { loadAiConfig, saveAiConfig } from "../state/aiActions";
import { reason } from "../state/groupActions";
import { cx } from "../state/selectors";
import { useStore } from "../state/store";
import { Icon, Pfb } from "./Icons";
import type { IconName } from "./Icons";

const MAX_VALUE = 400;

interface CardProps {
  title: string; icon: ReactNode; set: boolean; fromFile?: boolean; help: string; numeric?: boolean;
  /** Saves a value; throws (or returns a message) when it was refused. */
  save: (value: string) => Promise<string | null>;
  remove: () => Promise<string | null>;
}

/** One key: state, Add / Replace / Remove, the editor and the remove confirmation. */
function KeyCard({ title, icon, set, fromFile, help, numeric, save, remove }: CardProps) {
  const [mode, setMode] = useState<"" | "edit" | "confirm">("");
  const [val, setVal] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const run = async (act: () => Promise<string | null>, done: string) => {
    setBusy(true); setErr("");
    try {
      const e = await act();
      if (e) setErr(e); else { toast(done); setMode(""); setVal(""); setShow(false); }
    } catch (e) { setErr(reason(e, "Couldn't save it")); }
    setBusy(false);
  };
  const close = () => { setMode(""); setVal(""); setErr(""); };
  const state = set ? (fromFile ? "From the server file" : "Saved") : "Not set";

  return (
    <div className={cx("kcard", mode === "edit" && "edit")}>
      <div className="krow">
        <span className="sq">{icon}</span>
        <span className="kt"><b>{title}</b><span className={cx("kst", set && "on")}>{set ? <Icon n="check" c="s14" /> : null}{state}</span></span>
        {mode ? null : (
          <span className="kact">
            <button className="kbtn" onClick={() => setMode("edit")}>{set ? "Replace" : "Add"}</button>
            {set && !fromFile ? <button className="kbtn danger" onClick={() => setMode("confirm")}>Remove</button> : null}
          </span>
        )}
      </div>
      {mode === "confirm" ? (
        <div className="kconf"><span>Remove this key? What it turns on stops working.</span>
          <span className="kact">
            <button className="kbtn" onClick={close} disabled={busy}>Keep</button>
            <button className="kbtn danger solid" onClick={() => void run(remove, `${title} removed`)} disabled={busy}>Remove</button>
          </span></div>
      ) : null}
      {mode === "edit" ? (
        <form className="kedit" onSubmit={e => { e.preventDefault(); if (val.trim()) void run(() => save(val.trim()), `${title} saved`); }}>
          <div className="kin">
            <input type={show ? "text" : "password"} value={val} maxLength={MAX_VALUE} autoFocus autoComplete="off" spellCheck={false}
              inputMode={numeric ? "numeric" : undefined} aria-label={title}
              onChange={e => setVal(e.target.value)} placeholder={set ? "Paste the new value" : "Paste it here"} />
            <button type="button" className="keye" onClick={() => setShow(!show)} aria-label={show ? "Hide" : "Show"}><Icon n={show ? "eyeoff" : "eye"} c="s20" /></button>
          </div>
          <p className="khelp">{help}</p>
          {err ? <p className="khelp ask-err" role="alert">{err}</p> : null}
          <div className="kact end">
            <button type="button" className="kbtn" onClick={close} disabled={busy}>Cancel</button>
            <button type="submit" className="kbtn solid" disabled={busy || !val.trim()}>{busy ? "Saving…" : "Save"}</button>
          </div>
        </form>
      ) : null}
      {mode !== "edit" && err ? <p className="khelp ask-err" role="alert">{err}</p> : null}
    </div>
  );
}

/** The key of the provider that answers Ask AI (Settings > AI picks the provider and model). */
function AiKey() {
  const { aiConf: c } = useStore();
  useEffect(() => { void loadAiConfig(); }, []);
  if (!c) return <p className="sd">Loading…</p>;
  const change = <button className="kbtn" onClick={() => openPage("ai", undefined, "keys")}>Change</button>;
  const where = <div className="kprov"><span>Ask AI uses <b>{c.name}</b> · {c.model}</span>{change}</div>;
  if (c.local) return <>{where}<p className="knote">Runs on this computer, so it needs no key. Pick a provider such as Claude or OpenAI to use its key.</p></>;
  const base = { provider: c.provider, url: c.url, model: c.model };
  return (
    <>
      {where}
      <KeyCard title={`${c.name} API key`} icon={<Icon n="ai" />} set={c.hasKey} help="From your provider's website, under API keys."
        save={v => saveAiConfig({ ...base, key: v })} remove={() => saveAiConfig({ ...base, removeKey: true })} />
    </>
  );
}

const GROUPS: { title: string; note: string; ids: string[] }[] = [
  { title: "Catfish check", note: "Searches the web for a new person's photo. Without it, only their messages are checked.", ids: ["vision"] },
  { title: "GIFs", note: "GIF and sticker search in the message field.", ids: ["giphy"] },
  { title: "Telegram", note: "Telegram connects after both values are saved.", ids: ["tg_id", "tg_hash"] },
];

const ICON: Record<string, IconName> = { vision: "shield", giphy: "gif" };

export function KeysPage() {
  const [keys, setKeys] = useState<KeyInfo[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    void (async () => { try { setKeys(await (await getBackend()).keys()); } catch (e) { setErr(reason(e, "Couldn't load the keys")); } })();
  }, []);
  const setKey = async (id: string, value: string): Promise<null> => { setKeys(await (await getBackend()).setKeys({ [id]: value })); return null; };

  return (
    <>
      <p className="sd">Kept on your server. A saved key is never shown again, not even here.</p>
      <section className="kgrp"><div className="sec">AI</div><AiKey /></section>
      {err ? <p className="sd ask-err" role="alert">{err}</p> : null}
      {!keys && !err ? <p className="sd">Loading…</p> : null}
      {keys ? GROUPS.map(g => (
        <section key={g.title} className="kgrp">
          <div className="sec">{g.title}</div>
          {g.ids.map(id => keys.find(k => k.id === id)).map(k => (k ? (
            <KeyCard key={k.id} title={k.name} set={k.set} fromFile={k.fromFile} help={k.help} numeric={k.id === "tg_id"}
              icon={k.id.startsWith("tg") ? <Pfb pf="tg" size={32} /> : <Icon n={ICON[k.id] ?? "key"} />}
              save={v => setKey(k.id, v)} remove={() => setKey(k.id, "")} />
          ) : null))}
          <p className="knote">{g.note}</p>
        </section>
      )) : null}
    </>
  );
}
