/* GIFs and stickers from GIPHY: sending one into the open chat, and the owner's favourites (kept on the server). */
import { getBackend } from "../core/backend";
import type { Gif, Platform, SavedSticker } from "../core/types";
import { closeSheet, toast } from "./actions";
import { reason } from "./groupActions";
import { giveBackReply, takeReply } from "./msgActions";
import { setState, updateChat } from "./store";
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
  const replyTo = takeReply(c.id), asSticker = STICKER_APPS.includes(c.pf);
  toast(asSticker ? "Making the sticker…" : "Sending the GIF…");
  try {
    const m = await (await getBackend()).sendGif(c.id, g.id, g.title, replyTo);
    updateChat(c.id, x => append(x, m));
    toast(asSticker ? "Sticker sent" : "GIF sent");
  } catch (e) {
    giveBackReply(c.id, replyTo);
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

/* ---------- Stickers kept from messages ---------- */
export async function loadSavedStickers(): Promise<SavedSticker[]> { return (await getBackend()).savedStickers(); }

/** Keeps the sticker of one message (from the message menu); it shows under Favourites on the Stickers tab. */
export async function saveSticker(msgId: string): Promise<SavedSticker[] | null> {
  setState({ msgMenu: null });
  try {
    const list = await (await getBackend()).saveSticker(msgId);
    toast("Sticker saved. Find it under Favourites");
    return list;
  } catch (e) { toast(reason(e, "Couldn't save the sticker. Try again")); return null; }
}

/** Removes a kept sticker; returns the new list (or null when it failed, after saying so). */
export async function removeSavedSticker(id: string): Promise<SavedSticker[] | null> {
  try {
    const list = await (await getBackend()).removeSavedSticker(id);
    toast("Sticker removed");
    return list;
  } catch (e) { toast(reason(e, "Couldn't remove the sticker. Try again")); return null; }
}

let seen: SavedSticker[] | null = null;
/** What the last look found, so the picker opens with stickers in it while it asks again. */
export const seenBefore = (): SavedSticker[] | null => seen;
export async function loadSeenStickers(): Promise<SavedSticker[]> { return (seen = await (await getBackend()).seenStickers()); }

/** Sends a kept sticker, or one from the chat library (those carry the message they came from). */
export async function sendSavedSticker(c: ChatView, k: SavedSticker): Promise<void> {
  closeSheet();
  const replyTo = takeReply(c.id);
  try {
    const b = await getBackend();
    const m = k.msg ? await b.sendSeenSticker(c.id, k.msg, c.cur, replyTo) : await b.sendSavedSticker(c.id, k.id, c.cur, replyTo);
    updateChat(c.id, x => append(x, m));
  } catch (e) { giveBackReply(c.id, replyTo); toast(reason(e, "Couldn't send the sticker. Try again")); }
}
