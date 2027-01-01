/* Chat lists: the editor (name + which chats, like WhatsApp's Lists) and "Add to list" for one chat. */
import { useState } from "react";
import { MAX_LIST_NAME, openListEditor, removeList, saveList, toggleInList } from "../state/listActions";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { PeopleList } from "./PeopleList";
import { SRow, Toggle } from "./SRow";

/** New list (id undefined, `chat` ticked to start) or an existing one to rename, refill or delete. */
export function ListSheet({ id, chat }: { id?: string; chat?: string }) {
  const s = useStore();
  const old = id ? s.lists.find(l => l.id === id) : undefined;
  const [name, setName] = useState(old?.name ?? "");
  const [picked, setPicked] = useState<string[]>(old?.chats ?? (chat ? [chat] : []));
  const [busy, setBusy] = useState(false);
  if (id && !old) return <><h3>List</h3><div className="cempty">This list was deleted</div></>;

  const flip = (c: string) => setPicked(p => (p.includes(c) ? p.filter(x => x !== c) : [...p, c]));
  const save = async () => { setBusy(true); await saveList(id, name, picked); setBusy(false); };

  return (
    <PeopleList title={old ? "Edit list" : "New list"} sub={picked.length ? `${picked.length} chosen` : "Choose who is in it"} chats={s.chats} picked={picked} onPick={flip}
      footer={<button className="done lssave" onClick={save} disabled={busy || !name.trim()}>{old ? "Save" : name.trim() ? "Create list" : "Name the list first"}</button>}>
      <label className="lsname"><span>Name</span>
        <input value={name} maxLength={MAX_LIST_NAME} onChange={e => setName(e.target.value)} placeholder="Family, Friends, Judo…" aria-label="List name" /></label>
      {old ? <SRow icon="ban" t="Delete list" d="The chats stay in your inbox" onClick={() => removeList(old.id)} cls="danger" /> : null}
    </PeopleList>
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
