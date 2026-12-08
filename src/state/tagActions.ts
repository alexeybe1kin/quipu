/* The owner's tags on a chat: free words ("gym", "landlord") that Search finds the chat by. Kept on the server. */
import { getBackend } from "../core/backend";
import { toast } from "./actions";
import { getState, setState } from "./store";

export const MAX_TAGS = 12;
export const MAX_TAG_CHARS = 24;

/** A tag as it is kept: lower case, no leading #, single spaces. */
export const tidyTag = (t: string): string => t.trim().replace(/^#+/, "").split(/\s+/).join(" ").toLowerCase().slice(0, MAX_TAG_CHARS);

/** Replaces a chat's tags here at once and on the server; a failed save puts the old ones back. */
export function setTags(chatId: string, tags: string[]): void {
  const before = getState().chatTags;
  setState({ chatTags: { ...before, [chatId]: tags } });
  getBackend().then(b => b.setChatTags(chatId, tags)).then(
    kept => setState(s => ({ chatTags: { ...s.chatTags, [chatId]: kept } })),
    () => { setState({ chatTags: before }); toast("Couldn't save the tags"); },
  );
}

/** Tags used on other chats, the most used first: offered as one-tap choices. */
export function otherTags(chatId: string, limit: number): string[] {
  const all = getState().chatTags, mine = new Set(all[chatId] ?? []), n = new Map<string, number>();
  for (const [id, tags] of Object.entries(all)) if (id !== chatId) for (const t of tags) if (!mine.has(t)) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(x => x[0]);
}
