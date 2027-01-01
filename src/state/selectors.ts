/* Derived values and fixed tables: reach modes, durations, last message, emergency, sorting. */
import { mergeFixes } from "../core/fixes";
import type { Bridge, Platform, Reach } from "../core/types";
import type { IconName } from "../ui/Icons";
import type { AppState, ChatView, MsgView } from "./store";

export const REACH: Record<Reach, { name: string; desc: string; icon: IconName }> = {
  all: { name: "Everyone", desc: "Every chat notifies you", icon: "bell" },
  dnd: { name: "Do not disturb", desc: "Only urgent messages and emergencies", icon: "moon" },
  never: { name: "Never disturb", desc: "Only emergencies", icon: "shield" },
};
export const REACH_KEYS: Reach[] = ["all", "dnd", "never"];
export const DURS = ["1 hour", "Until 08:00", "Until I turn it off"];

const EMPTY: MsgView = { id: "", at: "", t: "" };

export const chatById = (s: AppState, id?: string | null): ChatView | undefined =>
  id ? s.chats.find(c => c.id === id) : undefined;
export const last = (c: ChatView): MsgView => mergeFixes(c.msgs).filter(m => !m.sched).slice(-1)[0] ?? EMPTY;
export const isEm = (c: ChatView, _s?: AppState): boolean => c.flag === "em";
/** Read receipts off for this chat (saved on the server; sample data uses receipts: "hold"). */
export const noReceipts = (c: ChatView): boolean => !!c.noReceipts || c.receipts === "hold";
export const held = (c: ChatView, s: AppState): boolean => s.modes.offline || noReceipts(c);
export const pfsOf = (c: ChatView): Platform[] => c.pfs || [c.pf];
export const isDown = (s: AppState, pf: Platform): boolean => s.bridges.some(b => b.pf === pf && !b.up && !b.unlinked);
/** Bridges with an account connected (an unlinked bridge only offers Connect). */
export const linkedBridges = (s: AppState): Bridge[] => s.bridges.filter(b => !b.unlinked);
export const downSince = (s: AppState, pf: Platform): string => s.bridges.find(b => b.pf === pf)?.since || "just now";
export const isWide = (): boolean => window.innerWidth >= 700;

/** The list chosen in the third filter row, if it still exists. */
export const currentList = (s: AppState) => (s.list ? s.lists.find(l => l.id === s.list) : undefined);
/** Passes the app switches: a chat on several apps passes when any of its apps is on. */
export const appsOn = (s: AppState, c: ChatView): boolean => !s.pfOff.length || pfsOf(c).some(p => !s.pfOff.includes(p));

/** What to look for, in lower case. */
export const searchText = (q: string): string => q.trim().toLowerCase();
/** One hashtag of a search. "#gym sam" also finds the tag "gym" on someone called Sam. */
function hasTag(c: ChatView, tags: string[], part: string): boolean {
  if (tags.some(t => t.includes(part))) return true;
  const gap = part.indexOf(" ");
  return gap > 0 && tags.some(t => t.includes(part.slice(0, gap))) && c.name.toLowerCase().includes(part.slice(gap + 1).trim());
}
/** Plain words look in names and tags. After a "#", only tags count, and several ("#gym #judo") must all be there. */
export function found(c: ChatView, tags: string[] = [], q: string): boolean {
  const [words, ...hash] = q.split("#").map(p => p.trim());
  if (words && !c.name.toLowerCase().includes(words) && !tags.some(t => t.includes(words))) return false;
  return !hash.length || (tags.length > 0 && hash.every(p => hasTag(c, tags, p)));
}

export function visibleChats(s: AppState): ChatView[] {
  /* Archived chats live only in the Archived list, as in WhatsApp. */
  /* The three filter rows combine: apps switched on, then All / Unread / Groups, then the chosen list. */
  /* A search looks through every chat, archived ones too, by name and by the owner's tags. */
  const q = searchText(s.q);
  let list = q ? s.chats.filter(c => found(c, s.chatTags[c.id], q))
    : s.folder === "archived" ? s.chats.filter(c => c.archived) : s.chats.filter(c => !c.archived && appsOn(s, c));
  if (q) { /* no other filter */ }
  else if (s.folder === "unread") list = list.filter(c => c.unread);
  else if (s.folder === "groups") list = list.filter(c => c.group);
  const chosen = q || s.folder === "archived" ? undefined : currentList(s);
  if (chosen) { const ids = new Set(chosen.chats); list = list.filter(c => ids.has(c.id)); }
  const by = {
    importance: (a: ChatView, b: ChatView) => (b.prio || 0) - (a.prio || 0),
    recent: (a: ChatView, b: ChatView) => s.order.indexOf(a.id) - s.order.indexOf(b.id),
    unread: (a: ChatView, b: ChatView) => Number(b.unread > 0) - Number(a.unread > 0),
  }[s.sort];
  /* The emergency lives in the capsule above the list, so its row sorts like any other chat. */
  return list.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || by(a, b));
}

/** Join class names, skipping falsy parts. */
export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(" ");
