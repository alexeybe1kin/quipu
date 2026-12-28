/* The owner's hashtags on a chat: free words ("gym", "landlord") that Search finds the chat by. Kept on the server,
   and shared by all linked accounts of one person. */
import { getBackend } from "../core/backend";
import { toast } from "./actions";
import { chatById, isWide } from "./selectors";
import { getState, setState } from "./store";
import type { ChatView } from "./store";

export const MAX_TAGS = 12;
export const MAX_TAG_CHARS = 24;

/** A tag as it is kept: lower case, no leading #, single spaces. */
export const tidyTag = (t: string): string => t.trim().replace(/^#+/, "").split(/\s+/).join(" ").toLowerCase().slice(0, MAX_TAG_CHARS);

/** Replaces a chat's tags here at once and on the server; a failed save puts the old ones back. */
export function setTags(chatId: string, tags: string[]): void {
  const before = getState().chatTags;
  setState({ chatTags: { ...before, [chatId]: tags } });
  const mine = ++edits, linked = !!chatById(getState(), chatId)?.peer;
  getBackend().then(async b => {
    const kept = await b.setChatTags(chatId, tags);
    if (mine !== edits) return; // a newer change is on its way
    setState(s => ({ chatTags: { ...s.chatTags, [chatId]: kept } }));
    if (!linked) return;
    const all = await b.chatTags().catch(() => null); // their chats on linked apps got the tags too
    if (all && mine === edits) setState({ chatTags: all });
  }).catch(() => { if (mine === edits) setState({ chatTags: before }); toast("Couldn't save the hashtags"); });
}
let edits = 0;

/** What someone typed or pasted ("#gym #judo", "gym, judo") as separate tags. */
export const splitTags = (text: string): string[] => [...new Set(text.split(/[#,]/).map(tidyTag).filter(Boolean))];

/** Shows every chat with this hashtag in the inbox. */
export const findTag = (t: string): void => setState(s => ({ q: `#${t}`, sheet: null, page: null, tab: "chats", open: isWide() ? s.open : null }));

/** The hashtag being typed (after the last #) replaced by the one picked; earlier ones stay. */
export const withTag = (q: string, t: string): string => `${q.slice(0, q.lastIndexOf("#"))}#${t}`;

/** Tags that fit the hashtag being typed, the most used first, with how many chats have each. Once one is written out
 *  in full there is nothing left to offer, and tags picked earlier are left out. */
export function tagChoices(q: string, all: Record<string, string[]>, chats: ChatView[]): [string, number][] {
  const parts = q.toLowerCase().split("#").slice(1).map(p => p.trim());
  const typed = parts.pop() ?? "", picked = new Set(parts), n = new Map<string, number>();
  for (const c of chats) for (const t of all[c.id] ?? []) if (t.includes(typed) && !picked.has(t)) n.set(t, (n.get(t) ?? 0) + 1);
  if (n.has(typed)) return [];
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Tags used on other chats, the most used first: offered as one-tap choices. */
export function otherTags(chatId: string, limit: number): string[] {
  const all = getState().chatTags, mine = new Set(all[chatId] ?? []), n = new Map<string, number>();
  for (const [id, tags] of Object.entries(all)) if (id !== chatId) for (const t of tags) if (!mine.has(t)) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(x => x[0]);
}
