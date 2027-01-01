/* Mock contacts: one person with accounts on several apps, finding someone by user name or number, and starting a
   chat with them. Kept in memory like the rest of the sample data. */
import type { Backend } from "./backend";
import type { Chat, Contact, ContactAccount, ContactCandidate, Platform, SavedContact } from "./types";

type ContactCalls = Pick<Backend, "dmWith" | "contact" | "setContact" | "setAccountMute" | "findPerson" | "linkCandidates" | "link" | "unlink" | "startChat" | "savedContacts" | "setPhoneContacts">;
interface Sample { chats: () => Chat[]; add: (c: Chat) => void }

const PREFIX: Record<Platform, string> = { wa: "whatsapp", ig: "instagram", tg: "telegram", tt: "tiktok", mx: "matrix" };
export const sampleUser = (pf: Platform, name: string) => `@${PREFIX[pf]}_${name}:sample`;
const appOf = (user: string) => (Object.keys(PREFIX) as Platform[]).find(p => user.startsWith(`@${PREFIX[p]}_`)) ?? "mx";
const idOf = (user: string) => user.slice(user.indexOf("_") + 1).split(":")[0];
const refuse = (why: string) => new Error(`POST /people/find failed: 400 ${why}`);

/** In WhatsApp's address book, never written to. */
const NO_CHAT: SavedContact[] = ["Aki", "Ben 🏋️", "Yael"].map((name, i) => ({ name, pf: "wa", user: sampleUser("wa", `44770090010${i}`), phone: `+44770090010${i}` }));

export function mockContacts({ chats, add }: Sample): ContactCalls {
  /** Accounts linked by hand, as groups of ids; anyone not in a group is their own person. */
  let groups: string[][] = [];
  const names: Record<string, string> = {};
  const mutes: Record<string, boolean | null> = {};
  const people: Record<string, { name?: string; muted?: boolean }> = {}; // by the group's first account

  let phone: { name: string; phone: string }[] = [];

  const chatOf = (user: string) => chats().find(c => !c.group && c.peer === user);
  const groupOf = (user: string) => groups.find(g => g.includes(user)) ?? [user];
  const nameOf = (user: string) => chatOf(user)?.name ?? names[user] ?? idOf(user);
  const contact = (user: string): Contact => {
    const g = groupOf(user), own = people[g[0]] ?? {}, muted = !!own.muted;
    const accounts = g.map((u): ContactAccount => {
      const c = chatOf(u), mute = mutes[u] ?? null;
      return { user: u, pf: appOf(u), name: nameOf(u), photo: c?.photo, photoFull: c?.photo, muted: mute, on: mute ?? muted, chat: c?.id };
    });
    const photo = accounts.find(a => a.photo)?.photo;
    return { id: 1, name: own.name ?? nameOf(g[0]), photo, photoFull: photo, muted, accounts };
  };
  const link = (user: string, other: string) => {
    const a = groupOf(user), b = groupOf(other);
    if (a !== b && !a.includes(other)) groups = [...groups.filter(g => g !== a && g !== b), [...a, ...b]];
  };

  return {
    dmWith: async user => chatOf(user)?.id ?? null,
    contact: async user => contact(user),
    setContact: async (user, patch) => { const k = groupOf(user)[0]; people[k] = { ...people[k], ...patch }; return contact(user); },
    setAccountMute: async (user, account, muted) => { mutes[account] = muted; return contact(user); },
    /* Anyone is found, except names that start with "nobody", so the "not found" line can be seen too. */
    findPerson: async (q, app) => {
      const text = q.trim(), number = /^[\d\s+().-]{7,}$/.test(text), pf = app ?? (number ? "wa" : "ig");
      if (pf === "wa" && !number) throw refuse("WhatsApp finds people by phone number, with the country code");
      const id = number ? text.replace(/\D/g, "") : text.replace(/[/?]+$/, "").split("/").pop()!.replace(/^@/, "").toLowerCase();
      if (!id || id.startsWith("nobody")) throw refuse("Nobody there matches that");
      const user = sampleUser(pf, id), handle = number ? `+${id}` : `@${id}`;
      names[user] ??= number ? handle : id;
      return { user, pf, name: nameOf(user), handle, photo: chatOf(user)?.photo, chat: chatOf(user)?.id };
    },
    linkCandidates: async user => chats().filter(c => !c.group && c.peer && !groupOf(user).includes(c.peer))
      .map((c): ContactCandidate => ({ user: c.peer!, pf: c.pf, name: c.name, photo: c.photo, chat: c.id })),
    savedContacts: async () => [
      ...chats().filter(c => c.saved).map((c): SavedContact => ({ name: c.name, pf: c.pf, user: c.peer, photo: c.photo, chat: c.id })),
      ...NO_CHAT.map((x): SavedContact => { const chat = chatOf(x.user!)?.id; names[x.user!] = x.name; return { ...x, chat }; }),
      ...phone.map(p => ({ ...p, chat: chatOf(sampleUser("wa", p.phone.slice(1)))?.id })),
    ],
    setPhoneContacts: async l => { phone = l; },
    link: async (user, other) => { link(user, other); return contact(user); },
    unlink: async account => { groups = groups.map(g => g.filter(u => u !== account)).filter(g => g.length > 1); },
    startChat: async (user, other) => {
      let c = chatOf(other);
      if (!c) { c = { id: other, name: nameOf(other), pf: appOf(other), peer: other, prio: 3, time: "", unread: 0, msgs: [] }; add(c); }
      link(user, other);
      return structuredClone(c);
    },
  };
}
