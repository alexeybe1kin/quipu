/* Who is who in the lists you pick people and chats from: the ones you talk to often, your contacts, groups, and
   everyone else (unknown numbers, codes, strangers), who stay out of the way until you search or open them. */
import type { ChatView } from "./store";

const RECENT_MS = 30 * 86_400_000;
/** This many messages from you in the last 30 days makes someone a person you talk to. */
const TALK_MIN = 3;
const OFTEN_MAX = 8;

export interface PeopleGroups { often: ChatView[]; contacts: ChatView[]; groups: ChatView[]; others: ChatView[] }

/** How much you wrote to them lately, from the messages the app holds. Their messages don't count: spam would. */
const wrote = (c: ChatView, now: number): number =>
  c.msgs.filter(m => m.me && !m.sched && !m.notice && (!m.ts || now - m.ts < RECENT_MS)).length;

/** Saved in an app's or the phone's address book, or marked by you. Writing to you doesn't make anyone a contact. */
const isContact = (c: ChatView): boolean => !!c.saved || !!c.pinned || c.trust === "trusted" || c.prio >= 4;

/** Sorts by the first letter, so an emoji in front of a name doesn't move it to the top. */
const sortName = (n: string): string => n.replace(/^[^\p{L}\p{N}]+/u, "") || n;
export const byName = (a: { name: string }, b: { name: string }): number => sortName(a.name).localeCompare(sortName(b.name));

/** Splits chats into the four parts. `order`: chat ids, the most recent first. */
export function groupPeople(chats: ChatView[], order: string[], now = Date.now()): PeopleGroups {
  const rank = new Map(order.map((id, i) => [id, i]));
  const recent = (a: ChatView, b: ChatView) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity);
  const people = chats.filter(c => !c.group);
  const talk = new Map(people.map(c => [c.id, wrote(c, now)]));
  const n = (c: ChatView) => talk.get(c.id) ?? 0;
  const talked = people.filter(c => n(c) >= TALK_MIN).sort((a, b) => n(b) - n(a) || recent(a, b));
  /* Past the first few, saved people are easy to find among the contacts; the unsaved would be nowhere else. */
  const often = talked.filter((c, i) => i < OFTEN_MAX || !isContact(c));
  const top = new Set(often);
  const contacts = people.filter(c => !top.has(c) && isContact(c)).sort(byName);
  const groups = chats.filter(c => c.group && !c.archived).sort(recent);
  const shown = new Set([...often, ...contacts, ...groups]);
  return { often, contacts, groups, others: chats.filter(c => !shown.has(c)).sort(recent) };
}

/** All the parts in one row, people you know first: the order of search results. */
export const inOrder = (g: PeopleGroups): ChatView[] => [...g.often, ...g.contacts, ...g.groups, ...g.others];
