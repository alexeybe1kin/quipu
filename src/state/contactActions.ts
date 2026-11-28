/* Contacts: open your chat with someone from a group, open their contact card. */
import { getBackend } from "../core/backend";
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
