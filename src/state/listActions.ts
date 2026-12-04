/* The owner's own chat lists (Family, Friends, Judo...): filter chips in the inbox, kept on the server. */
import { getBackend } from "../core/backend";
import type { ChatListDef } from "../core/types";
import { getState, setState } from "./store";
import { toast } from "./actions";

export const MAX_LIST_NAME = 40;

/** New lists from the server; a chosen list that is gone is no longer chosen. */
export function setLists(lists: ChatListDef[]): void {
  setState(s => ({
    lists,
    list: s.list && lists.some(l => l.id === s.list) ? s.list : null,
  }));
}

/** The server's own words for a refusal ("There is already a list with that name"), else a plain retry line. */
function why(e: unknown): string {
  const m = e instanceof Error ? /failed: 4\d\d (.+)$/.exec(e.message) : null;
  return m ? m[1] : "Couldn't reach your server. Try again";
}

/** Opens the list editor: an existing list by id, or a new one with `chat` already ticked. */
export const openListEditor = (id?: string, chat?: string) => setState({ sheet: { k: "list", id, msg: chat } });

/** Creates or saves a list. True when it worked (the sheet then closes). */
export async function saveList(id: string | undefined, name: string, chats: string[]): Promise<boolean> {
  const n = name.trim();
  if (!n || n.length > MAX_LIST_NAME) { toast(`A list name is 1 to ${MAX_LIST_NAME} characters`); return false; }
  try {
    const b = await getBackend();
    const lists = id ? await b.updateList(id, { name: n, chats }) : await b.createList(n, chats);
    setLists(lists);
    const made = id ? undefined : lists.find(l => l.name.toLowerCase() === n.toLowerCase());
    setState(s => ({ sheet: null, list: made ? made.id : s.list, page: s.page?.k === "list" ? { k: "folders" } : s.page }));
    toast(id ? `${n} saved` : `${n} created`);
    return true;
  } catch (e) {
    toast(why(e));
    return false;
  }
}

/** Deletes a list (the chats stay where they are). Undo makes it again. */
export async function removeList(id: string): Promise<void> {
  const old = getState().lists.find(l => l.id === id);
  if (!old) return;
  try {
    setLists(await (await getBackend()).deleteList(id));
    setState(s => ({ sheet: null, page: s.page?.k === "list" ? { k: "folders" } : s.page }));
    toast(`${old.name} deleted. The chats are still in your inbox`, () => { void saveList(undefined, old.name, old.chats); });
  } catch (e) {
    toast(why(e));
  }
}

/** Adds a chat to a list or takes it out. */
export async function toggleInList(listId: string, chatId: string): Promise<void> {
  const l = getState().lists.find(x => x.id === listId);
  if (!l) return;
  const chats = l.chats.includes(chatId) ? l.chats.filter(c => c !== chatId) : [...l.chats, chatId];
  setLists(getState().lists.map(x => (x.id === listId ? { ...x, chats } : x)));
  try {
    setLists(await (await getBackend()).updateList(listId, { chats }));
  } catch (e) {
    setLists(getState().lists.map(x => (x.id === listId ? l : x)));
    toast(why(e));
  }
}
