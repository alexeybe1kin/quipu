/* Forward: pick one or more chats (most recent first, searchable) and send them a copy of the message. */
import { useState } from "react";
import { forwardTo } from "../state/msgActions";
import { chatById } from "../state/selectors";
import { useStore } from "../state/store";
import { previewLine } from "./format";
import { Icon } from "./Icons";
import { PickRow } from "./ListSheet";

const MAX_TARGETS = 10;

export function ForwardSheet({ from, msgId }: { from: string; msgId: string }) {
  const s = useStore();
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const m = chatById(s, from)?.msgs.find(x => x.id === msgId);
  if (!m) return <><h3>Forward</h3><p className="sd">That message isn't loaded any more.</p></>;

  const rank = new Map(s.order.map((id, i) => [id, i]));
  const chats = s.chats.filter(c => !q || c.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(picked.includes(b.id)) - Number(picked.includes(a.id))
      || (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  const full = picked.length >= MAX_TARGETS;
  const flip = (id: string) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : full ? p : [...p, id]));
  const label = picked.length === 0 ? "Pick a chat"
    : picked.length === 1 ? `Send to ${chatById(s, picked[0])?.name ?? "1 chat"}` : `Send to ${picked.length} chats`;

  return (
    <>
      <h3>Forward</h3>
      <p className="sd fwd-what">{previewLine(m) || "Message"}</p>
      <label className="srch"><Icon n="search" c="s20" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search chats" aria-label="Search chats" autoFocus /></label>
      {full ? <p className="hint">Up to {MAX_TARGETS} chats at once</p> : null}
      <div className="lspick">
        {chats.map(c => <PickRow key={c.id} c={c} on={picked.includes(c.id)} onClick={() => flip(c.id)} />)}
        {chats.length ? null : <p className="hint">Nothing matches</p>}
      </div>
      <button className="done lssave" onClick={() => void forwardTo(msgId, picked)} disabled={!picked.length}>{label}</button>
    </>
  );
}
