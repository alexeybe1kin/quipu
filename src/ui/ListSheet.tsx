/* Chat lists: the editor (name + which chats, like WhatsApp's Lists) and "Add to list" for one chat. */
import { useState } from "react";
import { MAX_LIST_NAME, openListEditor, removeList, saveList, toggleInList } from "../state/listActions";
import { pfsOf } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Avatar } from "./Avatar";
import { Icon, PF } from "./Icons";
import { SRow, Toggle } from "./SRow";

/** New list (id undefined, `chat` ticked to start) or an existing one to rename, refill or delete. */
export function ListSheet({ id, chat }: { id?: string; chat?: string }) {
  const s = useStore();
  const old = id ? s.lists.find(l => l.id === id) : undefined;
  const [name, setName] = useState(old?.name ?? "");
  const [picked, setPicked] = useState<string[]>(old?.chats ?? (chat ? [chat] : []));
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  if (id && !old) return <><h3>List</h3><div className="cempty">This list was deleted</div></>;

  const flip = (c: string) => setPicked(p => (p.includes(c) ? p.filter(x => x !== c) : [...p, c]));
  const shown = s.chats.filter(c => !q || c.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(picked.includes(b.id)) - Number(picked.includes(a.id)) || a.name.localeCompare(b.name));
  const save = async () => { setBusy(true); await saveList(id, name, picked); setBusy(false); };

  return (
    <>
      <h3>{old ? "Edit list" : "New list"}</h3>
      <label className="lsname"><span>Name</span>
        <input value={name} maxLength={MAX_LIST_NAME} onChange={e => setName(e.target.value)} placeholder="Family, Friends, Judo…" aria-label="List name" autoFocus={!old} /></label>
      <div className="sec">Chats in this list{picked.length ? ` · ${picked.length}` : ""}</div>
      <label className="srch"><Icon n="search" c="s20" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search chats" aria-label="Search chats" /></label>
      <div className="lspick">
        {shown.map(c => <PickRow key={c.id} c={c} on={picked.includes(c.id)} onClick={() => flip(c.id)} />)}
        {shown.length ? null : <p className="hint">No chats match</p>}
      </div>
      <button className="done lssave" onClick={save} disabled={busy || !name.trim()}>{old ? "Save" : "Create list"}</button>
      {old ? <SRow icon="ban" t="Delete list" d="The chats stay in your inbox" onClick={() => removeList(old.id)} cls="danger" /> : null}
    </>
  );
}

export function PickRow({ c, on, onClick }: { c: ChatView; on: boolean; onClick: () => void }) {
  return (
    <button className="li" onClick={onClick} role="checkbox" aria-checked={on}>
      <Avatar c={c} cls="xs" pf={c.cur || c.pf} ring={false} />
      <div className="tx"><div className="a"><b>{c.name}</b></div><div className="b">{c.group ? "Group on" : "On"} {pfsOf(c).map(x => PF[x].name).join(" and ")}</div></div>
      <Toggle on={on} />
    </button>
  );
}

/** Which of the owner's lists one chat is in, each a toggle, plus a new list with this chat in it. */
export function AddToListSheet({ c }: { c: ChatView }) {
  const s = useStore();
  return (
    <>
      <h3>Lists for {c.name}</h3>
      {s.lists.length ? null : <p className="sd">Make lists like Family or Friends and pick them above your chats.</p>}
      {s.lists.map(l => (
        <SRow key={l.id} icon="chats" t={l.name} d={`${l.chats.length} ${l.chats.length === 1 ? "chat" : "chats"}`}
          onClick={() => toggleInList(l.id, c.id)} right={<Toggle on={l.chats.includes(c.id)} />} />
      ))}
      <SRow icon="plus" t="New list" d={`Starts with ${c.name}`} onClick={() => openListEditor(undefined, c.id)} />
    </>
  );
}
