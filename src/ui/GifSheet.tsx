/* The GIF picker: GIPHY's GIFs and stickers (search, or trending when empty) and your favourites. A tap sends;
   the star keeps one. On WhatsApp and Telegram the server sends it as a moving sticker. */
import { useEffect, useRef, useState } from "react";
import { getBackend } from "../core/backend";
import type { Gif } from "../core/types";
import { STICKER_APPS, gifPreview, loadFavorites, sendGif, toggleFavorite } from "../state/gifActions";
import { reason } from "../state/groupActions";
import { cx } from "../state/selectors";
import type { ChatView } from "../state/store";
import { Icon, PF } from "./Icons";

type Tab = "gifs" | "stickers" | "favs";
const TABS: [Tab, string][] = [["gifs", "GIFs"], ["stickers", "Stickers"], ["favs", "Favourites"]];
const TYPE_PAUSE = 350;
const MAX_QUERY = 50;
const PAGE = 24;

interface Found { list: Gif[]; more: boolean; error?: string }

function useSearch(tab: Tab, q: string, page: number): Found | null {
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => {
    if (tab === "favs") return;
    let live = true;
    if (page === 0) setFound(null);
    const t = window.setTimeout(() => {
      void getBackend().then(b => b.searchGifs(q.trim(), tab === "stickers", page * PAGE)).then(
        list => { if (live) setFound(f => ({ list: page && f ? [...f.list, ...list.filter(g => !f.list.some(x => x.id === g.id))] : list, more: list.length >= PAGE })); },
        e => { if (live) setFound(f => ({ list: page && f ? f.list : [], more: false, error: reason(e, "Couldn't load GIFs. Try again") })); },
      );
    }, page ? 0 : TYPE_PAUSE);
    return () => { live = false; window.clearTimeout(t); };
  }, [tab, q, page]);
  return found;
}

function Tile({ g, fav, onSend, onStar }: { g: Gif; fav: boolean; onSend: () => void; onStar: () => void }) {
  const label = g.title || (g.sticker ? "Sticker" : "GIF");
  return (
    <div className={cx("gif", g.sticker && "stk")} style={g.w && g.h ? { aspectRatio: `${g.w} / ${g.h}` } : undefined}>
      <button className="gif-go" onClick={onSend} aria-label={`Send ${label}`}><img src={gifPreview(g.id)} alt="" loading="lazy" /></button>
      <button className={cx("gif-star", fav && "on")} onClick={onStar} aria-pressed={fav}
        aria-label={fav ? `Remove ${label} from favourites` : `Save ${label} to favourites`}><Icon n="star" c="s16" /></button>
    </div>
  );
}

export function GifSheet({ c }: { c: ChatView }) {
  const [tab, setTab] = useState<Tab>("gifs");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [favs, setFavs] = useState<Gif[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const found = useSearch(tab, q, page);

  useEffect(() => {
    let live = true;
    loadFavorites().then(f => { if (live) setFavs(f); }, () => { if (live) setFavs([]); });
    return () => { live = false; };
  }, []);
  useEffect(() => { setPage(0); }, [tab, q]);

  const isFav = (g: Gif) => !!favs?.some(f => f.id === g.id);
  const star = async (g: Gif) => { const next = await toggleFavorite(g, !isFav(g)); if (next) setFavs(next); };
  const list = tab === "favs" ? favs : found?.list ?? null;
  const asSticker = STICKER_APPS.includes(c.pf);

  return (
    <div className="gifsheet">
      <h3>GIFs and stickers</h3>
      <p className="sd">{asSticker ? `On ${PF[c.pf].name} a GIF goes out as a moving sticker.` : `On ${PF[c.pf].name} a GIF goes out as a short looping video.`}</p>
      <div className="seg gif-tabs" role="tablist">
        {TABS.map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} className={cx(tab === k && "on")} onClick={() => setTab(k)}>{t}</button>)}
      </div>
      {tab !== "favs" ? (
        <label className="gif-q glass"><Icon n="search" c="s20" />
          <input ref={input} value={q} maxLength={MAX_QUERY} onChange={e => setQ(e.target.value)}
            placeholder={tab === "stickers" ? "Search stickers" : "Search GIPHY"} aria-label={tab === "stickers" ? "Search stickers" : "Search GIFs"} />
          {q ? <button className="ib" onClick={() => { setQ(""); input.current?.focus(); }} aria-label="Clear search"><Icon n="close" c="s18" /></button> : null}
        </label>
      ) : null}
      {list === null ? <p className="hint gif-note">Loading…</p>
        : found?.error && tab !== "favs" && !list.length ? <p className="hint gif-note" role="alert">{found.error}</p>
        : !list.length ? <p className="hint gif-note">{tab === "favs" ? "Tap the star on a GIF to keep it here." : `Nothing found for “${q.trim()}”.`}</p>
        : (
          <div className="gif-grid">
            {list.map(g => <Tile key={g.id} g={g} fav={isFav(g)} onSend={() => void sendGif(c, g)} onStar={() => void star(g)} />)}
          </div>
        )}
      {tab !== "favs" && found?.more ? <button className="gif-more" onClick={() => setPage(p => p + 1)}>Show more</button> : null}
      <p className="gif-by">Powered by GIPHY</p>
    </div>
  );
}
