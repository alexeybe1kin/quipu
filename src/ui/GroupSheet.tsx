/* New group: pick the app, a name and people you already chat with there; Quipu makes it on that app. */
import { useState } from "react";
import { makeGroup } from "../state/groupActions";
import { cx, linkedBridges } from "../state/selectors";
import { useStore } from "../state/store";
import type { Platform } from "../core/types";
import { PF, Pfb } from "./Icons";
import { PeopleList } from "./PeopleList";

const MAX_GROUP_NAME = 100;

export function GroupSheet() {
  const s = useStore();
  const apps = linkedBridges(s).map(b => b.pf).filter((p): p is Platform => p === "wa" || p === "ig");
  const [pf, setPf] = useState<Platform | undefined>(apps[0]);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  if (!pf) return <><h3>New group</h3><p className="sd">Connect WhatsApp or Instagram in Settings first.</p></>;

  const least = pf === "ig" ? 2 : 1;
  const people = s.chats.filter(c => c.pf === pf && !c.group && c.peer);
  const flip = (id: string) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  const pick = (p: Platform) => { setPf(p); setPicked([]); };
  const ready = picked.length >= least && (pf !== "wa" || name.trim().length > 0);
  const go = async () => { setBusy(true); await makeGroup(pf, name, picked); setBusy(false); };

  return (
    <PeopleList key={pf} title="New group" sub={picked.length ? `${picked.length} chosen` : `Choose people on ${PF[pf].name}`} chats={people} picked={picked} onPick={flip}
      empty={`No chats with people on ${PF[pf].name} yet`}
      footer={<button className="done lssave" onClick={go} disabled={busy || !ready}>
        {picked.length < least ? `Pick at least ${least} ${least === 1 ? "person" : "people"}` : pf === "wa" && !name.trim() ? "Name the group first" : `Make group with ${picked.length}`}</button>}>
      {apps.length > 1 ? <div className="pfpick">{apps.map(p => (
        <button key={p} className={cx(pf === p && "on")} onClick={() => pick(p)} aria-pressed={pf === p}><Pfb pf={p} size={44} />{PF[p].name}</button>
      ))}</div> : null}
      {pf === "wa" ? <label className="lsname"><span>Name</span>
        <input value={name} maxLength={MAX_GROUP_NAME} onChange={e => setName(e.target.value)} placeholder="Family, Judo, Trip…" aria-label="Group name" /></label>
        : <p className="sd fwd-what">Instagram names a new group after its people.</p>}
    </PeopleList>
  );
}
