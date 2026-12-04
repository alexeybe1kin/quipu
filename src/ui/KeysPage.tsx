/* Settings > Keys: service keys kept on the server, grouped by what they turn on. Each key is a row with its state
   (Saved / From the server file / Not set) and Add, Replace or Remove; Add and Replace open an editor in place.
   The app never gets a saved value back, so there is nothing to show or copy. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { KeyInfo } from "../core/types";
import { toast } from "../state/actions";
import { reason } from "../state/groupActions";
import { cx } from "../state/selectors";
import { Icon, Pfb } from "./Icons";
import type { IconName } from "./Icons";

const MAX_VALUE = 400;

const GROUPS: { title: string; note: string; ids: string[] }[] = [
  { title: "Catfish check", note: "Searches the web for a new person's photo. Without it, only their messages are checked.", ids: ["vision"] },
  { title: "GIFs", note: "GIF and sticker search in the message field.", ids: ["giphy"] },
  { title: "Telegram", note: "Both values come from my.telegram.org > API development tools. Telegram connects after both are saved.", ids: ["tg_id", "tg_hash"] },
];

const ICON: Record<string, IconName> = { vision: "shield", giphy: "gif" };

function KeyRow({ k, onSaved }: { k: KeyInfo; onSaved: (keys: KeyInfo[]) => void }) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [val, setVal] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const send = async (value: string) => {
    setBusy(true); setErr("");
    try {
      onSaved(await (await getBackend()).setKeys({ [k.id]: value }));
      toast(value ? `${k.name} saved` : `${k.name} removed`);
      setEditing(false); setConfirm(false); setVal(""); setShow(false);
    } catch (e) { setErr(reason(e, "Couldn't save it")); }
    setBusy(false);
  };
  const state = k.set ? (k.fromFile ? "From the server file" : "Saved") : "Not set";

  return (
    <div className={cx("kcard", editing && "edit")}>
      <div className="krow">
        <span className="sq">{k.id.startsWith("tg") ? <Pfb pf="tg" size={32} /> : <Icon n={ICON[k.id] ?? "key"} />}</span>
        <span className="kt"><b>{k.name}</b><span className={cx("kst", k.set && "on")}>{k.set ? <Icon n="check" c="s14" /> : null}{state}</span></span>
        {editing || confirm ? null : (
          <span className="kact">
            <button className="kbtn" onClick={() => setEditing(true)}>{k.set ? "Replace" : "Add"}</button>
            {k.set && !k.fromFile ? <button className="kbtn danger" onClick={() => setConfirm(true)}>Remove</button> : null}
          </span>
        )}
      </div>
      {confirm ? (
        <div className="kconf"><span>Remove this key? What it turns on stops working.</span>
          <span className="kact">
            <button className="kbtn" onClick={() => setConfirm(false)} disabled={busy}>Keep</button>
            <button className="kbtn danger solid" onClick={() => void send("")} disabled={busy}>Remove</button>
          </span></div>
      ) : null}
      {editing ? (
        <form className="kedit" onSubmit={e => { e.preventDefault(); if (val.trim()) void send(val.trim()); }}>
          <div className="kin">
            <input type={show ? "text" : "password"} value={val} maxLength={MAX_VALUE} autoFocus autoComplete="off" spellCheck={false}
              inputMode={k.id === "tg_id" ? "numeric" : undefined} aria-label={k.name}
              onChange={e => setVal(e.target.value)} placeholder={k.set ? "Paste the new value" : "Paste it here"} />
            <button type="button" className="keye" onClick={() => setShow(!show)} aria-label={show ? "Hide" : "Show"}><Icon n={show ? "eyeoff" : "eye"} c="s20" /></button>
          </div>
          <p className="khelp">{k.help}</p>
          {err ? <p className="khelp ask-err" role="alert">{err}</p> : null}
          <div className="kact end">
            <button type="button" className="kbtn" onClick={() => { setEditing(false); setVal(""); setErr(""); }} disabled={busy}>Cancel</button>
            <button type="submit" className="kbtn solid" disabled={busy || !val.trim()}>{busy ? "Saving…" : "Save"}</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

export function KeysPage() {
  const [keys, setKeys] = useState<KeyInfo[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    void (async () => { try { setKeys(await (await getBackend()).keys()); } catch (e) { setErr(reason(e, "Couldn't load the keys")); } })();
  }, []);

  return (
    <>
      <p className="sd">Kept on your server. A saved key is never shown again, not even here.</p>
      {err ? <p className="sd ask-err" role="alert">{err}</p> : null}
      {!keys && !err ? <p className="sd">Loading…</p> : null}
      {keys ? GROUPS.map(g => (
        <section key={g.title} className="kgrp">
          <div className="sec">{g.title}</div>
          {g.ids.map(id => keys.find(k => k.id === id)).map(k => (k ? <KeyRow key={k.id} k={k} onSaved={setKeys} /> : null))}
          <p className="knote">{g.note}</p>
        </section>
      )) : null}
    </>
  );
}
