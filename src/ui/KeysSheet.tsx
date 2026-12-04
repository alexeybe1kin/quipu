/* Settings > Keys: service keys kept on the server (Google Vision, GIPHY, Telegram). The app only learns whether each is
   set; a saved value is never shown again. An empty field leaves the key as it is. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { KeyInfo } from "../core/types";
import { closeSheet, toast } from "../state/actions";
import { reason } from "../state/groupActions";

const MAX_VALUE = 400;

export function KeysSheet() {
  const [keys, setKeys] = useState<KeyInfo[] | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    void (async () => {
      try { setKeys(await (await getBackend()).keys()); } catch (e) { setErr(reason(e, "Couldn't load the keys")); }
    })();
  }, []);

  const change = Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim()));
  const save = async () => {
    setBusy(true); setErr("");
    try {
      setKeys(await (await getBackend()).setKeys(change));
      setVals({}); toast("Keys saved on your server"); closeSheet();
    } catch (e) { setErr(reason(e, "Couldn't save the keys")); }
    setBusy(false);
  };
  const remove = async (id: string) => {
    setErr("");
    try { setKeys(await (await getBackend()).setKeys({ [id]: "" })); } catch (e) { setErr(reason(e, "Couldn't remove the key")); }
  };

  return (
    <>
      <h3>Keys</h3>
      <p className="emnote">Kept on your server. After you save one, it is never shown again.</p>
      {!keys && !err ? <p className="emnote">Loading…</p> : null}
      {keys?.map(k => (
        <div key={k.id}>
          <label className="lsname"><span>{k.name}{k.set ? " · saved" : ""}</span>
            <input type="password" value={vals[k.id] ?? ""} maxLength={MAX_VALUE} autoComplete="off" spellCheck={false} aria-label={k.name}
              onChange={e => setVals({ ...vals, [k.id]: e.target.value })}
              placeholder={k.set ? (k.fromFile ? "Set in the server file. Paste to replace" : "Saved. Paste a new one to replace it") : "Paste it here"} /></label>
          <p className="emnote keyhelp">{k.help}</p>
          {k.set && !k.fromFile ? <button className="myph-rm" onClick={() => void remove(k.id)}>Remove</button> : null}
        </div>
      ))}
      {err ? <p className="emnote ask-err" role="alert">{err}</p> : null}
      {keys ? <button className="done lssave" onClick={() => void save()} disabled={busy || !Object.keys(change).length}>Save</button> : null}
      <p className="emnote">Telegram connects after both Telegram values are saved.</p>
    </>
  );
}
