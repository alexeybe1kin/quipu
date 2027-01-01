/* Sample calls: one chat with every kind of call an app can report, and the bare line WhatsApp gives. */
import type { Chat, Message } from "./types";

type Line = Omit<Message, "id">;
const ago = (days: number, hh: number, mm: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hh, mm, 0, 0);
  return { ts: d.getTime(), at: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}` };
};

export const CALLS: Omit<Chat, "msgs"> & { msgs: Line[] } = {
  id: "oren", name: "Oren", pf: "tg", prio: 3, label: "Friends", time: "16:43", unread: 0, msgs: [
    { ...ago(1, 20, 14), t: "Video call ended (12 minutes)", call: { kind: "video", end: "ended", secs: 727 } },
    { ...ago(0, 12, 28), t: "Finished?" },
    { ...ago(0, 15, 59), t: "Call missed", call: { kind: "voice", end: "missed" } },
    { ...ago(0, 16, 0), t: "Call when you can, it's important" },
    { ...ago(0, 16, 0), t: "I left my bottle at the gym" },
    { ...ago(0, 16, 2), t: "Video call missed", call: { kind: "video", end: "missed" } },
    { ...ago(0, 16, 40), t: "Call missed", me: true, read: true, call: { kind: "voice", end: "missed" } },
    { ...ago(0, 16, 42), t: "Call ended (8 seconds)", call: { kind: "voice", end: "ended", secs: 8 } },
    { ...ago(0, 16, 43), t: "Call ended (1 minute and 12 seconds)", me: true, read: true, call: { kind: "voice", end: "ended", secs: 72 } },
  ],
};
/** What WhatsApp's bridge reports: a call came in, and nothing about how it went. */
export const WA_CALL: Line = { at: "08:03", t: "Incoming call. Use the WhatsApp app to answer.", call: {} };
