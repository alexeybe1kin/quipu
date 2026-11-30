/* New group: pick the app, a name and people you already chat with there; Quipu makes it on that app. */
import { useState } from "react";
import { makeGroup } from "../state/groupActions";
import { cx, linkedBridges } from "../state/selectors";
import { useStore } from "../state/store";
import type { Platform } from "../core/types";
import { Icon, PF, Pfb } from "./Icons";
import { PickRow } from "./ListSheet";

const MAX_GROUP_NAME = 100;

export function GroupSheet() {
  const s = useStore();
  const apps = linkedBridges(s).map(b => b.pf).filter((p): p is Platform => p === "wa" || p === "ig");
  const [pf, setPf] = useState<Platform | undefined>(apps[0]);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  if (!pf) return <><h3>New group</h3><p className="sd">Connect WhatsApp or Instagram in Settings first.</p></>;

  const least = pf === "ig" ? 2 : 1;
  const people = s.chats.filter(c => c.pf === pf && !c.group && c.peer && (!q || c.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => Number(picked.includes(b.id)) - Number(picked.includes(a.id)) || a.name.localeCompare(b.name));
  const flip = (id: string) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  const pick = (p: Platform) => { setPf(p); setPicked([]); };
  const ready = picked.length >= least && (pf !== "wa" || name.trim().length > 0);
  const go = async () => { setBusy(true); await makeGroup(pf, name, picked); setBusy(false); };

  return (
    <>
      <h3>New group</h3>
      {apps.length > 1 ? <div className="pfpick">{apps.map(p => (
        <button key={p} className={cx(pf === p && "on")} onClick={() => pick(p)} aria-pressed={pf === p}><Pfb pf={p} size={44} />{PF[p].name}</button>
      ))}</div> : null}
      {pf === "wa" ? <label className="lsname"><span>Name</span>
        <input value={name} maxLength={MAX_GROUP_NAME} onChange={e => setName(e.target.value)} placeholder="Family, Judo, Trip…" aria-label="Group name" autoFocus /></label>
        : <p className="sd">Instagram names a new group after its people. Rename it in Instagram.</p>}
      <div className="sec">People on {PF[pf].name}{picked.length ? ` · ${picked.length}` : ""}</div>
      <label className="srch"><Icon n="search" c="s20" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" /></label>
      <div className="lspick">
        {people.map(c => <PickRow key={c.id} c={c} on={picked.includes(c.id)} onClick={() => flip(c.id)} />)}
        {people.length ? null : <p className="hint">{q ? "Nobody matches" : `No chats with people on ${PF[pf].name} yet`}</p>}
      </div>
      <button className="done lssave" onClick={go} disabled={busy || !ready}>
        {picked.length < least ? `Pick at least ${least} ${least === 1 ? "person" : "people"}` : `Make group with ${picked.length}`}</button>
    </>
  );
}
