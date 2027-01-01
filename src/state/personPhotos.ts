/* Photos you add to a person: picked on the device, cut to a square here, kept on your server. The main one is
   their picture everywhere in Quipu; the person and their apps never get it. */
import { getBackend } from "../core/backend";
import type { Contact } from "../core/types";
import { toast } from "./actions";
import { squareJpeg } from "./profileActions";
import { updateChat } from "./store";

/** The most photos one person can have (the server's limit). */
export const MAX_PERSON_PHOTOS = 12;
const SIDE = 1024; // pixels: these open full screen

/** Their chats show the new picture at once, without waiting for the live event. */
function showIn(k: Contact): Contact {
  const main = k.photos?.find(p => p.main);
  for (const a of k.accounts) if (a.chat) updateChat(a.chat, c => ({ ...c, photo: main ? main.photo : a.photo }));
  return k;
}

/** Adds the picked files one by one; `onChange` gets the person after each. */
export async function addPersonPhotos(user: string, had: number, files: File[], onChange: (k: Contact) => void): Promise<void> {
  const pick = files.slice(0, MAX_PERSON_PHOTOS - had);
  let added = 0;
  for (const f of pick) {
    try {
      const photo = await squareJpeg(f, SIDE);
      onChange(showIn(await (await getBackend()).addPersonPhoto(user, photo)));
      added++;
    } catch { /* counted below */ }
  }
  if (added < pick.length) toast(added ? `Added ${added} of ${pick.length} photos. Try the rest again` : "Couldn't add that photo. Try again");
  else if (pick.length < files.length) toast(`Added ${added}. A person can have up to ${MAX_PERSON_PHOTOS}`);
}

/** Makes a photo the main one; null goes back to the photo from their app. */
export async function setMainPhoto(user: string, id: number | null, onChange: (k: Contact) => void): Promise<void> {
  try { onChange(showIn(await (await getBackend()).setMainPhoto(user, id))); }
  catch { toast("Couldn't change the photo. Try again"); }
}

export async function removePersonPhoto(user: string, id: number, onChange: (k: Contact) => void): Promise<void> {
  try { onChange(showIn(await (await getBackend()).removePersonPhoto(user, id))); }
  catch { toast("Couldn't remove the photo. Try again"); }
}
