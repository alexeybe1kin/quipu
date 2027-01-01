/* "Save for…" (from the Feed: pick the person this video is for) and a chat's saved videos (from the message box:
   put one in the message, or remove it). */
import { chatById } from "../state/selectors";
import { useStore } from "../state/store";
import { putSavedInDraft, removeSaved, saveFor, savedFor, useSaved } from "../state/savedActions";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";
import { PeopleList } from "./PeopleList";

const where = (url: string) => (url.includes("tiktok.com") ? "TikTok video" : "Instagram reel");

export function SaveForSheet({ url }: { url: string }) {
  const s = useStore();
  return (
    <PeopleList title="Save for" chats={s.chats.filter(c => !c.group)} onPick={id => void saveFor(id, url)}>
      <p className="sd fwd-what">This {where(url)} waits in their chat until you send it.</p>
    </PeopleList>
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
