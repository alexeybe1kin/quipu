/* GIFs and stickers from GIPHY: sending one into the open chat, and the owner's favourites (kept on the server). */
import { getBackend } from "../core/backend";
import type { Gif, Platform } from "../core/types";
import { closeSheet, toast } from "./actions";
import { reason } from "./groupActions";
import { updateChat } from "./store";
import type { ChatView, MsgView } from "./store";

/** Apps where the server sends a GIF as a moving sticker (the rest get a looping video). */
export const STICKER_APPS: Platform[] = ["wa", "tg"];

/** GIPHY's CDN serves every GIF by id: a small preview for the picker. */
export const gifPreview = (id: string) => `https://media.giphy.com/media/${id}/200w.webp`;

const append = (c: ChatView, m: MsgView): ChatView => ({
  ...c, msgs: [...c.msgs.filter(x => x.id !== m.id).map(x => ({ ...x, fresh: false })), { ...m, fresh: true }], time: m.at,
});

export async function sendGif(c: ChatView, g: Gif): Promise<void> {
  closeSheet();
  const asSticker = STICKER_APPS.includes(c.pf);
  toast(asSticker ? "Making the sticker…" : "Sending the GIF…");
  try {
    const m = await (await getBackend()).sendGif(c.id, g.id, g.title);
    updateChat(c.id, x => append(x, m));
    toast(asSticker ? "Sticker sent" : "GIF sent");
  } catch (e) {
    toast(reason(e, asSticker ? "Couldn't send the sticker. Try again" : "Couldn't send the GIF. Try again"));
  }
}

export async function loadFavorites(): Promise<Gif[]> { return (await getBackend()).gifFavorites(); }

/** Saves or removes a favourite; returns the new list (or null when it failed, after saying so). */
export async function toggleFavorite(g: Gif, on: boolean): Promise<Gif[] | null> {
  try {
    const b = await getBackend();
    const list = on ? await b.addGifFavorite(g) : await b.removeGifFavorite(g.id);
    toast(on ? "Saved to favourites" : "Removed from favourites");
    return list;
  } catch (e) {
    toast(reason(e, "Couldn't change your favourites. Try again"));
    return null;
  }
}
