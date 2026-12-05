/* Contacts: open your chat with someone from a group, open their contact card, see their photo full size. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import { openViewer } from "./msgActions";
import { openChat, openSheet, toast } from "./actions";

/** Tapping a name in a group: your one-to-one chat with them, if you have one. */
export async function openDmWith(user: string, name: string): Promise<void> {
  try {
    const chat = await (await getBackend()).dmWith(user);
    if (chat) openChat(chat);
    else toast(`You have no chat with ${name} yet`);
  } catch {
    toast("Couldn't reach your server");
  }
}

export const openContact = (user: string) => openSheet("contact", user);

/** Opens a person's photo full screen: the full-size one when the server has it, else the small one. */
export function openPhoto(full?: string, small?: string): void {
  const src = full || small;
  if (src) openViewer({ kind: "image", src, thumb: small });
}

/** The full-size photo of a one-to-one chat's person (from their contact card), once loaded. */
export function useFullPhoto(user?: string): string | undefined {
  const [full, setFull] = useState<string | undefined>();
  useEffect(() => {
    setFull(undefined);
    if (!user) return;
    let live = true;
    getBackend().then(b => b.contact(user)).then(k => { if (live) setFull(k.photoFull); }, () => { /* the small photo will do */ });
    return () => { live = false; };
  }, [user]);
  return full;
}
