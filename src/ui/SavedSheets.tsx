/* "Save for…" (from the Feed: pick the person this video is for) and a chat's saved videos (from the message box:
   put one in the message, or remove it). */
import { useState } from "react";
import { chatById } from "../state/selectors";
import { useStore } from "../state/store";
import { putSavedInDraft, removeSaved, saveFor, savedFor, useSaved } from "../state/savedActions";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";
import { PickRow } from "./ListSheet";

const where = (url: string) => (url.includes("tiktok.com") ? "TikTok video" : "Instagram reel");

export function SaveForSheet({ url }: { url: string }) {
  const s = useStore();
  const saved = useSaved();
  const [q, setQ] = useState("");
  const rank = new Map(s.order.map((id, i) => [id, i]));
  const mine = new Set(saved.map(x => x.chat));
  const chats = s.chats.filter(c => !c.group && (!q || c.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id)) || (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  return (
    <>
      <h3>Save for…</h3>
      <p className="sd">Pick who this {where(url)} is for. It waits in their chat until you send it.</p>
      <label className="srch"><Icon n="search" c="s20" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" autoFocus /></label>
      <div className="lspick">
        {chats.slice(0, 60).map(c => <PickRow key={c.id} c={c} on={false} onClick={() => void saveFor(c.id, url)} />)}
        {chats.length ? null : <p className="hint">Nothing matches</p>}
      </div>
    </>
  );
}

export function SavedListSheet({ c }: { c: ChatView }) {
  const list = savedFor(useSaved(), c.id);
  const s = useStore();
  return (
    <>
      <h3>Saved for {chatById(s, c.id)?.name ?? c.name}</h3>
      {list.length ? <p className="sd">Send one when it fits the conversation. "Use" puts it in your message.</p> : <p className="sd">Nothing saved for them yet. Tap "Save for…" in the Feed.</p>}
      {list.map(x => (
        <div key={x.id} className="svrow">
          <Icon n="play" c="s18" />
          <a className="svlink" href={x.url} target="_blank" rel="noopener noreferrer">{where(x.url)} · {new Date(x.ts).toLocaleDateString()}</a>
          <button className="mini" onClick={() => putSavedInDraft(x)}>Use</button>
          <button className="ib" onClick={() => void removeSaved(x.id)} aria-label="Remove"><Icon n="close" c="s18" /></button>
        </div>
      ))}
    </>
  );
}
