/* The GIF and Sticker tabs of the picker: GIPHY by category (or a search), and your favourites. A tap sends; the
   star keeps one. On WhatsApp and Telegram the server sends a GIF as a moving sticker. */
import { useEffect, useRef, useState } from "react";
import { getBackend } from "../core/backend";
import type { Gif, SavedSticker } from "../core/types";
import { gifPreview, loadFavorites, loadSavedStickers, removeSavedSticker, sendGif, sendSavedSticker, toggleFavorite } from "../state/gifActions";
import { reason } from "../state/groupActions";
import { cx } from "../state/selectors";
import type { ChatView } from "../state/store";
import { Emo } from "./Emoji";
import { Icon } from "./Icons";

/** A category: its picture (an emoji), its name, and what it searches GIPHY for ("" = trending, null = favourites). */
type Cat = [icon: string, name: string, query: string | null];
const GIF_CATS: Cat[] = [["🔥", "Trending", ""], ["⭐", "Favourites", null], ["😂", "Haha", "haha"], ["😢", "Sad", "sad"],
  ["❤️", "Love", "love"], ["👍", "Reactions", "reaction"], ["⚽", "Sports", "sports"], ["📺", "TV and movies", "movie"]];
const STICKER_CATS: Cat[] = [["🔥", "Trending", ""], ["⭐", "Favourites", null], ["❤️", "Love", "love"], ["👋", "Greetings", "hello"],
  ["😀", "Happy", "happy"], ["😢", "Sad", "sad"], ["😠", "Angry", "angry"], ["🎉", "Celebrate", "celebrate"]];
const TYPE_PAUSE = 350;
const MAX_QUERY = 50;
const PAGE = 24;

interface Found { list: Gif[]; more: boolean; error?: string }

/** GIPHY's answer for a query (trending when empty), page by page; null while the first page loads. */
function useSearch(stickers: boolean, q: string | null, page: number): Found | null {
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => {
    if (q === null) return;
    let live = true;
    if (page === 0) setFound(null);
    const t = window.setTimeout(() => {
      void getBackend().then(b => b.searchGifs(q, stickers, page * PAGE)).then(
        list => { if (live) setFound(f => ({ list: page && f ? [...f.list, ...list.filter(g => !f.list.some(x => x.id === g.id))] : list, more: list.length >= PAGE })); },
        e => { if (live) setFound(f => ({ list: page && f ? f.list : [], more: false, error: reason(e, "Couldn't load. Try again") })); },
      );
    }, page ? 0 : TYPE_PAUSE);
    return () => { live = false; window.clearTimeout(t); };
  }, [stickers, q, page]);
  return found;
}

function Tile({ g, fav, onSend, onStar }: { g: Gif; fav: boolean; onSend: () => void; onStar: () => void }) {
  const label = g.title || (g.sticker ? "Sticker" : "GIF");
  return (
    <div className={cx("gif", g.sticker && "stk")} style={!g.sticker && g.w && g.h ? { aspectRatio: `${g.w} / ${g.h}` } : undefined}>
      <button className="gif-go" onClick={onSend} aria-label={`Send ${label}`}><img src={gifPreview(g.id)} alt="" loading="lazy" /></button>
      <button className={cx("gif-star", fav && "on")} onClick={onStar} aria-pressed={fav}
        aria-label={fav ? `Remove ${label} from favourites` : `Save ${label} to favourites`}><Icon n="star" c="s16" /></button>
    </div>
  );
}

export function PickerGifs({ c, stickers, close }: { c: ChatView; stickers: boolean; close: () => void }) {
  const cats = stickers ? STICKER_CATS : GIF_CATS;
  const [cat, setCat] = useState(0);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [favs, setFavs] = useState<Gif[] | null>(null);
  const [kept, setKept] = useState<SavedSticker[]>([]); // stickers saved from messages, shown first under Favourites
  const input = useRef<HTMLInputElement>(null);
  const typed = q.trim();
  const query = typed || cats[cat][2];
  const found = useSearch(stickers, query, page);

  useEffect(() => {
    let live = true;
    loadFavorites().then(f => { if (live) setFavs(f); }, () => { if (live) setFavs([]); });
    if (stickers) loadSavedStickers().then(k => { if (live) setKept(k); }, () => undefined);
    return () => { live = false; };
  }, [stickers]);
  useEffect(() => { setPage(0); }, [cat, typed]);

  const isFav = (g: Gif) => !!favs?.some(f => f.id === g.id);
  const star = async (g: Gif) => { const next = await toggleFavorite(g, !isFav(g)); if (next) setFavs(next); };
  const mine = query === null;
  const list = mine ? favs?.filter(f => !!f.sticker === stickers) ?? null : found?.list ?? null;
  const what = stickers ? "stickers" : "GIFs";
  const mineKept = mine && stickers ? kept : [];
  const drop = async (k: SavedSticker) => { const next = await removeSavedSticker(k.id); if (next) setKept(next); };

  return (
    <>
      <div className="pk-cats" role="tablist" aria-label={`${stickers ? "Sticker" : "GIF"} categories`}>
        {cats.map(([icon, name], i) => (
          <button key={name} role="tab" aria-selected={!typed && cat === i} aria-label={name} title={name} className={cx(!typed && cat === i && "on")}
            onClick={() => { setQ(""); setCat(i); }}><Emo t={icon} /></button>
        ))}
      </div>
      <label className="pk-q"><Icon n="search" c="s20" />
        <input ref={input} value={q} maxLength={MAX_QUERY} onChange={e => setQ(e.target.value)}
          placeholder={`Search ${what} via GIPHY`} aria-label={`Search ${what}`} />
        {q ? <button className="ib" onClick={() => { setQ(""); input.current?.focus(); }} aria-label="Clear search"><Icon n="close" c="s18" /></button> : null}
      </label>
      <div className="pk-body">
        {list === null ? <p className="hint gif-note">Loading…</p>
          : found?.error && !mine && !list.length ? <p className="hint gif-note" role="alert">{found.error}</p>
          : !list.length && !mineKept.length ? <p className="hint gif-note">{mine ? stickers ? "Stickers you save from a message, and ones you star here, are kept here." : `Tap the star on one of the ${what} to keep it here.` : `Nothing found for “${typed}”.`}</p>
          : <div className={stickers ? "pk-stk" : "gif-grid"}>
              {mineKept.map(k => (
                <div key={k.id} className="gif stk">
                  <button className="gif-go" onClick={() => { close(); void sendSavedSticker(c, k); }} aria-label="Send saved sticker"><img src={k.src} alt="" loading="lazy" /></button>
                  <button className="gif-star on" onClick={() => void drop(k)} aria-pressed aria-label="Remove saved sticker"><Icon n="star" c="s16" /></button>
                </div>
              ))}
              {list.map(g => <Tile key={g.id} g={g} fav={isFav(g)} onSend={() => { close(); void sendGif(c, g); }} onStar={() => void star(g)} />)}
            </div>}
        {!mine && found?.more ? <button className="gif-more" onClick={() => setPage(p => p + 1)}>Show more</button> : null}
      </div>
    </>
  );
}
