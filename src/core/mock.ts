/* Mock backend: the Smart Social mock's sample people, chats and messages, kept in memory, with live events. */
import type { Backend } from "./backend";
import type { BlockScope, Bridge, Chat, Message, Modes, Platform, ServerEvent } from "./types";

const photo = (p: string) => `https://randomuser.me/api/portraits/${p}.jpg`;
/** Display time the mock uses for anything sent now (the sample scene is set at 19:12). */
const NOW = "19:12";

type Seed = Omit<Chat, "msgs"> & { msgs: Omit<Message, "id">[] };

const SEED: Seed[] = [
  { id: "irina", name: "Irina", photo: photo("women/68"), pf: "wa", pfs: ["wa", "tg"], prio: 5, label: "Family", dndPass: true, time: "08:30", unread: 4, flag: "em", msgs: [
    { at: "07:55", t: "Are you awake?" }, { at: "08:02", t: "Please call me" },
    { at: "08:29", t: "I'm at the hospital with Dad. Call me when you see this" }, { at: "08:30", t: "He's ok, they're doing tests" }] },
  { id: "maya", name: "Maya", photo: photo("women/44"), pf: "wa", pfs: ["wa", "ig"], prio: 5, label: "Friends", time: "19:10", unread: 2, flag: "urg", pinned: true, typing: true,
    suggest: ["Yes, 8 works, see you there", "Running late, 8:30?"], msgs: [
    { at: "13:02", t: "you still up for tonight?", pf: "wa" }, { at: "13:03", t: "Jules got us a table at 8", pf: "wa" }, { at: "19:10", t: "so are we doing tonight or not", pf: "ig" }] },
  { id: "priya", name: "Priya", photo: photo("women/90"), pf: "dc", prio: 4, label: "Work", time: "18:45", unread: 2, flag: "wait", wait: "Waiting 2 h",
    suggest: ["Yes, which version do you need?", "On it, before 10"], msgs: [
    { at: "18:44", t: "Can you send the slides before 10 tomorrow?" }, { at: "18:45", t: "Also can you add the Q3 numbers from the sheet Ben sent on Tuesday" }] },
  { id: "tomas", name: "Tomás", photo: photo("men/46"), pf: "ig", prio: 3, label: "Friends", time: "16:10", unread: 0, flag: "seen", seen: "3 h", msgs: [
    { at: "15:55", t: "loved your story" }, { at: "16:10", t: "are you coming on saturday?" }] },
  { id: "jonas", name: "Jonas", photo: photo("men/12"), pf: "dc", prio: 3, label: "Work", time: "17:15", unread: 0, msgs: [
    { at: "17:10", t: "pushed the fix, can you check?" }, { at: "17:15", t: "on it tomorrow morning", me: true, read: true },
    { at: "Tomorrow 09:00", t: "checked it, looks good", me: true, sched: true }] },
  { id: "alex", name: "Alex", photo: photo("men/22"), pf: "ig", prio: 1, label: "", time: "Yesterday", unread: 3, flag: "new", receipts: "hold", msgs: [
    { at: "21:02", t: "hey" }, { at: "21:20", t: "???" }, { at: "21:41", t: "why aren't you answering me. answer me now" }] },
  { id: "kenji", name: "Kenji", photo: photo("men/75"), pf: "dc", prio: 2, label: "Friends", time: "17:45", unread: 7, muted: true, msgs: [
    { at: "17:44", t: "anyone up for a game?" }, { at: "17:45", t: "in, give me 10 min", me: true, read: false }] },
  { id: "sam", name: "Sam", photo: photo("men/32"), pf: "wa", prio: 4, label: "Friends", time: "Wed", unread: 0, flag: "quiet", msgs: [
    { at: "Wed", t: "hey, all good? haven't heard from you", me: true, read: true }] },
  { id: "lena", name: "Lena", photo: photo("women/26"), pf: "tt", prio: 4, label: "Friends", time: "18:35", unread: 0, streak: 23, msgs: [
    { at: "18:34", t: "that video is you", me: true, read: true }, { at: "18:35", t: "rude but accurate" }] },
  { id: "zoe", name: "Zoe", photo: photo("women/17"), pf: "tg", prio: 2, label: "", time: "Sun", unread: 1, msgs: [
    { at: "Sun", t: "see you next week", me: true, read: true }, { at: "Sun", t: "sent you the photos" }] },
];

const withIds = (s: Seed): Chat => ({ ...s, msgs: s.msgs.map((m, i) => ({ ...m, id: `${s.id}-${i + 1}` })) });

export function mockBackend(): Backend {
  let chats: Chat[] = SEED.map(withIds);
  let modes: Modes = { reach: "all", until: "Until I turn it off", offline: false, softLanding: true };
  const bridgeList: Bridge[] = [
    { pf: "wa", up: true }, { pf: "ig", up: true }, { pf: "dc", up: false, since: "12 min ago" }, { pf: "tt", up: true }, { pf: "tg", up: true },
  ];
  const listeners = new Set<(e: ServerEvent) => void>();
  let seq = 100;

  const find = (id: string): Chat => {
    const c = chats.find(x => x.id === id);
    if (!c) throw new Error(`No chat ${id}`);
    return c;
  };
  const patch = (id: string, p: Partial<Chat>) => { chats = chats.map(c => (c.id === id ? { ...c, ...p } : c)); };
  const addMessage = (chatId: string, m: Omit<Message, "id">): Message => {
    const msg: Message = { ...m, id: `${chatId}-${++seq}` };
    const c = find(chatId);
    patch(chatId, { msgs: [...c.msgs, msg], ...(m.sched ? {} : { time: m.at }) });
    return msg;
  };

  return {
    listChats: async () => structuredClone(chats),
    getChat: async id => structuredClone(find(id)),
    send: async (chatId, text, pf: Platform) => addMessage(chatId, { at: NOW, t: text, me: true, read: false, pf }),
    schedule: async (chatId, text, at) => addMessage(chatId, { at, t: text, me: true, sched: true }),
    markRead: async chatId => { patch(chatId, { unread: 0 }); },
    setMuted: async (chatId, muted) => { patch(chatId, { muted }); },
    setPriority: async (chatId, prio) => { patch(chatId, { prio }); },
    block: async (chatId, _scope: BlockScope) => { chats = chats.filter(c => c.id !== chatId); },
    getModes: async () => ({ ...modes }),
    setModes: async p => { modes = { ...modes, ...p }; return { ...modes }; },
    bridges: async () => bridgeList.map(b => ({ ...b })),
    connectStart: async () => { throw new Error("Connecting an app needs your own server"); },
    connectWait: async () => { throw new Error("Connecting an app needs your own server"); },
    connectCancel: async () => {},
    subscribe(onEvent) {
      listeners.add(onEvent);
      /* Maya is typing in the sample scene; the event says so the way the server would. */
      const t = setTimeout(() => onEvent({ type: "typing", chatId: "maya", typing: true }), 0);
      return () => { clearTimeout(t); listeners.delete(onEvent); };
    },
  };
}
