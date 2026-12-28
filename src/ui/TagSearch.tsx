/* Under the search box while you type a hashtag: your tags with how many chats have each. A tap picks one, and a
   second "#" narrows it down further. */
import { setState, useStore } from "../state/store";
import { tagChoices, withTag } from "../state/tagActions";

const SHOWN = 12;

export function TagSearch() {
  const { q, chatTags, chats } = useStore();
  if (!q.includes("#")) return null;
  const any = Object.values(chatTags).some(t => t.length);
  const list = tagChoices(q, chatTags, chats).slice(0, SHOWN);
  if (!any) return <p className="tagsr-none">No hashtags yet. Hold a chat and tap Hashtags to add the first one.</p>;
  if (!list.length) return null;
  return (
    <div className="tagsr" role="group" aria-label="Your hashtags">
      {/* pointerdown is stopped so the keyboard stays up while you pick */}
      {list.map(([t, n]) => <button key={t} onPointerDown={e => e.preventDefault()} onClick={() => setState({ q: withTag(q, t) })}>#{t}<small>{n}</small></button>)}
    </div>
  );
}
