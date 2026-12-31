/* More sample chats: a contact without a photo, someone you write to often, and the strangers every inbox collects. */
import type { Seed } from "./mock";

const mine = (...t: string[]) => t.map(x => ({ at: "Tue", t: x, me: true, read: true }));

export const MORE_CHATS: Seed[] = [
  { id: "nadia", name: "Nadia 📚", saved: true, pf: "wa", prio: 0, time: "Tue", unread: 0, msgs: [{ at: "Tue", t: "gave the book back, thanks" }] },
  { id: "omri", name: "עומרי", saved: true, pf: "wa", prio: 0, time: "Tue", unread: 0, msgs: [...mine("יאללה", "אני בדרך", "חמש דקות"), { at: "Tue", t: "סבבה" }] },
  { id: "judo", name: "🥋 Judo team", group: true, pf: "wa", prio: 0, time: "Mon", unread: 0, msgs: [{ at: "Mon", who: "Omer", t: "Training moved to 18:00" }] },
  { id: "code", name: "+44 7700 900123", pf: "wa", prio: 0, time: "3 Dec", unread: 0, msgs: [{ at: "3 Dec", t: "Your code is 000000" }] },
  { id: "shop", name: "+44 7700 900456", pf: "wa", prio: 0, time: "1 Dec", unread: 0, msgs: [{ at: "1 Dec", t: "Your order is ready to collect" }] },
  { id: "eye", name: "👁️🔺", pf: "ig", prio: 0, time: "28 Nov", unread: 0, msgs: [{ at: "28 Nov", t: "hey" }] },
];
