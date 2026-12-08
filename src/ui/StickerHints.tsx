/* Stickers that match what you are typing, in a strip above the message field (a short phrase only). A tap sends
   the sticker instead of the text; the x hides the strip until the field is empty again. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { Gif, SavedSticker } from "../core/types";
import { setDraft } from "../state/chatActions";
import { gifPreview, sendGif, sendSavedSticker } from "../state/gifActions";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";

const TYPE_PAUSE = 450;
const MIN_CHARS = 2;
const MAX_CHARS = 24;
const MAX_WORDS = 3;
const SHOW = 12;

/** The phrase to look up, or "" when the text is too short, too long or a link. */
export function hintQuery(draft: string): string {
  const q = draft.trim();
  if (q.length < MIN_CHARS || q.length > MAX_CHARS || q.split(/\s+/).length > MAX_WORDS || /https?:|www\./i.test(q)) return "";
  return q;
}

export function StickerHints({ c, draft }: { c: ChatView; draft: string }) {
  const q = hintQuery(draft);
  const [found, setFound] = useState<{ q: string; list: Gif[]; mine: SavedSticker[] | null } | null>(null); // mine: from your own stickers
  const [hidden, setHidden] = useState(false);

  useEffect(() => { if (!draft) setHidden(false); }, [draft]);
  useEffect(() => {
    if (!q || hidden) return;
    let live = true;
    const t = window.setTimeout(() => {
      // Your own stickers once the AI has tagged them; GIPHY only while none are tagged.
      void getBackend().then(async b => {
        const own = await b.searchMyStickers(q).catch(() => null);
        if (own && own.tagged > 0) return { q, list: [], mine: own.stickers.slice(0, SHOW) };
        return { q, list: (await b.searchGifs(q, true, 0)).slice(0, SHOW), mine: null };
      }).then(
        f => { if (live) setFound(f); },
        () => { if (live) setFound({ q, list: [], mine: null }); }, // no key or no network: no strip, the message still sends
      );
    }, TYPE_PAUSE);
    return () => { live = false; window.clearTimeout(t); };
  }, [q, hidden]);

  if (!q || hidden || !found || found.q !== q || !(found.mine ?? found.list).length) return null;
  return (
    <div className="hints" role="group" aria-label="Stickers for what you typed">
      <div className="hints-row">
        {found.mine?.map(k => (
          <button key={k.id} type="button" onClick={() => { setDraft(""); void sendSavedSticker(c, k); }} aria-label="Send sticker"><img src={k.src} alt="" loading="lazy" /></button>
        ))}
        {found.list.map(g => (
          <button key={g.id} type="button" onClick={() => { setDraft(""); void sendGif(c, { ...g, sticker: true }); }}
            aria-label={`Send sticker ${g.title || ""}`}><img src={gifPreview(g.id)} alt="" loading="lazy" /></button>
        ))}
      </div>
      <button type="button" className="hints-x" onClick={() => setHidden(true)} aria-label="Hide sticker suggestions"><Icon n="close" c="s16" /></button>
    </div>
  );
}
