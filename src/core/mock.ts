/* Mock backend: the Smart Social mock's sample people, chats and messages, kept in memory, with live events. */
import type { Backend } from "./backend";
import { MORE_CHATS } from "./mockMore";
import { mockContacts, sampleUser } from "./mockContacts";
import { SAID, mockTranscript } from "./mockSpeech";
import { withVote } from "./poll";
import type { ChatAbout, LookupState, DateNote, SavedSticker, BlockScope, Bridge, Chat, ChatListDef, Message, Modes, Platform, Reaction, Gif, ReplyRef, ServerEvent, Me, AiConfig, ScamCheck, GuardResult, KeyInfo, MatchAsk, Recap, Saved, StreakChat, StreakConf, StreakState } from "./types";
import { mockPhotos } from "./mockPhotos";
import { CALLS, WA_CALL } from "./mockCalls";

const SAMPLE_CHECK: ScamCheck = {
  score: 70, level: "high", photo: "searched", ai: true, at: Date.now(), guess: "male model", entities: ["Model", "Portrait photography"],
  signs: [
    { t: "Their photo is on 4 websites", d: "Real people's photos are rarely this widely posted. Could also be a public figure", w: 35 },
    { t: "Photo found on Pinterest", d: "Photos from photo sites are a classic fake profile", w: 25 },
    { t: "Sweet talk from a stranger", d: "Pet names from someone you never met", w: 10 },
  ],
  sources: [
    { url: "https://www.pinterest.com/pin/0000", title: "Men's style inspiration", site: "pinterest.com", full: true },
    { url: "https://example.com/model-portfolio", title: "Portfolio: studio portraits", site: "example.com", full: true },
    { url: "https://example.org/blog/summer", title: "Summer looks 2026", site: "example.org", full: true },
    { url: "https://example.net/profile/1234", title: "Profile", site: "example.net", full: true },
    { url: "https://forum.example/thread/9", title: "Is this guy real?", site: "forum.example", full: false },
  ],
};

/* Real GIPHY ids (their CDN needs no key), so the picker shows moving GIFs on sample data too. */
const SAMPLE_GIFS: Gif[] = [
  { id: "3o7aD2saalBwwftBIY", title: "Happy Friday", w: 200, h: 113 },
  { id: "l0MYt5jPR6QX5pnqM", title: "Thumbs up", w: 200, h: 200 },
];
let gifFavs: Gif[] = [];
let kept: SavedSticker[] = [];

const photo = (p: string) => `https://randomuser.me/api/portraits/${p}.jpg`;
/** Display time the mock uses for anything sent now (the sample scene is set at 19:12). */
const NOW = "19:12";

export type Seed = Omit<Chat, "msgs"> & { msgs: Omit<Message, "id">[] };

const SEED: Seed[] = [
  { id: "irina", name: "Irina", saved: true, photo: photo("women/68"), pf: "wa", pfs: ["wa", "tg"], prio: 5, label: "Family", dndPass: true, time: "08:30", unread: 4, flag: "em", msgs: [
    { at: "07:55", t: "Are you awake?" }, { at: "08:02", t: "Please call me" }, WA_CALL,
    { at: "08:29", t: "I'm at the hospital with Dad. Call me when you see this" }, { at: "08:30", t: "He's ok, they're doing tests" }] },
  { id: "maya", name: "Maya", saved: true, photo: photo("women/44"), pf: "wa", pfs: ["wa", "ig"], prio: 5, label: "Friends", time: "19:10", unread: 2, flag: "urg", pinned: true, typing: true,
    suggest: ["Yes, 8 works, see you there", "Running late, 8:30?"], msgs: [
    { at: "13:02", t: "you still up for tonight?", pf: "wa" }, { at: "13:03", t: "Jules got us a table at 8", pf: "wa" }, { at: "19:10", t: "so are we doing tonight or not", pf: "ig" }] },
  { id: "priya", name: "Priya", saved: true, photo: photo("women/90"), pf: "tg", prio: 4, label: "Work", time: "18:45", unread: 2, flag: "wait", wait: "Waiting 2 h",
    suggest: ["Yes, which version do you need?", "On it, before 10"], msgs: [
    { at: "18:44", t: "Can you send the slides before 10 tomorrow?" }, { at: "18:45", t: "Also can you add the Q3 numbers from the sheet Ben sent on Tuesday" }] },
  { id: "tomas", name: "Tomás", photo: photo("men/46"), pf: "ig", prio: 3, label: "Friends", time: "16:10", unread: 0, flag: "seen", seen: "3 h", msgs: [
    { at: "15:55", t: "loved your story" }, { at: "16:10", t: "are you coming on saturday?" }] },
  { id: "jonas", name: "Jonas", saved: true, photo: photo("men/12"), pf: "tg", prio: 3, label: "Work", time: "17:15", unread: 0, msgs: [
    { at: "17:10", t: "pushed the fix, can you check?" }, { at: "17:15", t: "on it tomorrow morning", me: true, read: true },
    { at: "Tomorrow 09:00", t: "checked it, looks good", me: true, sched: true }] },
  { id: "alex", name: "Alex", photo: photo("men/22"), pf: "ig", prio: 1, label: "", time: "Yesterday", unread: 3, flag: "new", receipts: "hold", msgs: [
    { at: "21:02", t: "hey" }, { at: "21:20", t: "???" }, { at: "21:41", t: "why aren't you answering me. answer me now" }] },
  { id: "kenji", name: "Kenji", saved: true, photo: photo("men/75"), pf: "tg", prio: 2, label: "Friends", time: "17:45", unread: 7, muted: true, msgs: [
    { at: "17:44", t: "anyone up for a game?" }, { at: "17:45", t: "in, give me 10 min", me: true, read: false }] },
  { id: "sam", name: "Sam", saved: true, photo: photo("men/32"), pf: "wa", prio: 4, label: "Friends", time: "Wed", unread: 0, flag: "quiet", msgs: [
    { at: "Wed", t: "hey, all good? haven't heard from you", me: true, read: true }] },
  { id: "lena", name: "Lena", photo: photo("women/26"), pf: "tt", prio: 4, label: "Friends", time: "18:35", unread: 0, streak: 23, msgs: [
    { at: "18:34", t: "that video is you", me: true, read: true }, { at: "18:35", t: "rude but accurate" }] },
  { id: "noah", name: "Noah", photo: photo("men/61"), pf: "tt", prio: 2, label: "Friends", time: "Mon", unread: 0, streak: 112, msgs: [
    { at: "Mon", t: "this one got me", me: true, read: true }] },
  { id: "mila", name: "Mila", photo: photo("women/52"), pf: "tt", prio: 2, label: "", time: "Sat", unread: 0, streak: 8, msgs: [
    { at: "Sat", t: "😂😂" }] },
  { id: "zoe", name: "Zoe", saved: true, photo: photo("women/17"), pf: "tg", prio: 2, label: "", time: "Sun", unread: 1, msgs: [
    { at: "Sun", t: "see you next week", me: true, read: true }, { at: "Sun", t: "sent you the photos" }] },
];

/* ---------- Sample media: inline pictures and a generated tone, so the mock needs no network ---------- */
const svg = (w: number, h: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`)}`;
const COVER = svg(600, 800, `<rect width="600" height="800" fill="#1d2a3a"/><circle cx="300" cy="330" r="150" fill="#e8e2d0"/>
  <circle cx="350" cy="300" r="150" fill="#1d2a3a"/><rect y="560" width="600" height="240" fill="#2b3d52"/>
  <text x="300" y="660" fill="#e8e2d0" font-family="Georgia,serif" font-size="44" text-anchor="middle">The Left Hand</text>
  <text x="300" y="715" fill="#e8e2d0" font-family="Georgia,serif" font-size="44" text-anchor="middle">of Darkness</text>`);
const STICKER = svg(160, 160, `<circle cx="80" cy="80" r="72" fill="#ffcc4d"/>
  <path d="M48 62c8-12 20-12 28 0M84 62c8-12 20-12 28 0" stroke="#664500" stroke-width="7" fill="none" stroke-linecap="round"/>
  <path d="M44 92q36 40 72 0z" fill="#664500"/><path d="M58 104q22 14 44 0" fill="#ff7a8a"/>`);
const VIDEO_THUMB = svg(640, 360, `<rect width="640" height="360" fill="#203028"/><rect y="250" width="640" height="110" fill="#2f4a3a"/>
  <circle cx="500" cy="90" r="40" fill="#f3d27a"/><path d="M0 250l140-90 120 70 110-100 270 120z" fill="#3e6150"/>`);
const CARD_IMG = svg(1200, 630, `<rect width="1200" height="630" fill="#2a2433"/><circle cx="600" cy="315" r="180" fill="#d8c7a8"/>
  <circle cx="660" cy="280" r="180" fill="#2a2433"/>`);
const VOICE_WAVE = [0.2, 0.5, 0.8, 0.6, 0.3, 0.7, 0.9, 0.5, 0.4, 0.8, 0.6, 0.3, 0.5, 0.9, 0.7, 0.4, 0.2, 0.6, 0.8, 0.5, 0.3, 0.4, 0.7, 0.2];
const FILE_SRC = `data:text/plain;charset=utf-8,${encodeURIComponent("1. Does Genly change?\n2. What does the ice crossing do to them?\n")}`;

/** A quiet 220 Hz tone shaped by the wave, as an 8 kHz WAV data URL, so the voice player really plays. */
function toneWav(seconds: number, wave: number[]): string {
  const rate = 8000, n = Math.round(rate * seconds), bytes = new Uint8Array(44 + n);
  const dv = new DataView(bytes.buffer);
  const str = (o: number, t: string) => [...t].forEach((ch, i) => dv.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF"); dv.setUint32(4, 36 + n, true); str(8, "WAVEfmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true); dv.setUint32(24, rate, true); dv.setUint32(28, rate, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true);
  str(36, "data"); dv.setUint32(40, n, true);
  for (let i = 0; i < n; i++) {
    const env = wave[Math.floor((i / n) * wave.length)] ?? 0;
    bytes[44 + i] = 128 + Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 40 * env);
  }
  let bin = "";
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return `data:audio/wav;base64,${btoa(bin)}`;
}

/** A sent time `days` ago at hh:mm, with its display time. */
function when(days: number, hh: number, mm: number): { ts: number; at: string } {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hh, mm, 0, 0);
  return { ts: d.getTime(), at: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}` };
}

const OMER_HELLO = "שבוע טוב לכולם! מתי נפגשים?";
const REVIEW = "https://example.com/reviews/left-hand-of-darkness";

/** A group chat that shows every kind of message. Ids are club-1, club-2, ... in this order. */
const CLUB: Seed = { id: "club", name: "Book club", group: true, pf: "wa", prio: 4, label: "Friends", time: "09:41", unread: 0, msgs: [
  { ...when(24, 18, 20), who: "Dana", t: "Next pick: The Left Hand of Darkness?" },
  { ...when(24, 18, 22), t: "Omer joined the group", notice: true },
  { ...when(24, 18, 31), who: "Omer", t: "", media: { kind: "image", src: COVER, w: 600, h: 800 } },
  { ...when(1, 21, 5), t: "Finished it last night 🙌", me: true, read: true, reacts: [{ k: "❤️", n: 2 }] },
  { ...when(1, 21, 7), who: "Dana", t: "", media: { kind: "voice", src: toneWav(3, VOICE_WAVE), dur: 3000, wave: VOICE_WAVE }, words: { text: SAID.en, lang: "en" } },
  { ...when(1, 21, 9), who: "Dana", t: "", media: { kind: "sticker", src: STICKER, w: 160, h: 160 } },
  { ...when(0, 9, 12), who: "Omer", t: OMER_HELLO },
  { ...when(0, 9, 15), who: "Dana", t: "Thursday at 8 works for me", edited: true,
    reply: { id: "club-7", who: "Omer", t: OMER_HELLO }, reacts: [{ k: "👍", n: 2, me: true }, { k: "🙏", n: 1 }] },
  { ...when(0, 9, 20), who: "Omer", t: "", media: { kind: "file", src: FILE_SRC, name: "discussion-questions.txt", size: 2380, mime: "text/plain" } },
  { ...when(0, 9, 21), who: "Omer", t: "", deleted: true },
  { ...when(0, 9, 30), who: "Dana", t: `Found a great review ${REVIEW}`,
    preview: { url: REVIEW, title: "Winter, and the people who live in it", img: CARD_IMG,
      desc: "Fifty years on, the novel about the planet Gethen still asks what changes when nobody is fixed as one thing." } },
  { ...when(0, 9, 34), t: "Love that idea, I'll bring snacks", me: true, read: false, reply: { id: "club-5", who: "Dana", t: "", kind: "voice" } },
  { ...when(0, 9, 36), who: "Omer", t: "אני מביא יין, תגידי לדנה שתזמין אותי גם" },
  { ...when(0, 9, 36), who: "Omer", t: "אותה*" },
  { ...when(0, 9, 38), t: "Sounds good, see you tomorow at 8", me: true, read: true },
  { ...when(0, 9, 38), t: "*tomorrow", me: true, read: true },
  { ...when(0, 9, 40), who: "Omer", t: "Incoming voice call. Use the WhatsApp app to answer.", call: { kind: "voice" } },
  { ...when(0, 9, 41), who: "Omer", t: "", media: { kind: "video", src: "", thumb: VIDEO_THUMB, w: 640, h: 360, dur: 42000 } },
] };

/** Add the owner's emoji, or take it away if it is already theirs (what the server does on react). */
function toggleReaction(list: Reaction[] | undefined, k: string): Reaction[] {
  const cur = list ?? [], hit = cur.find(r => r.k === k);
  if (!hit) return [...cur, { k, n: 1, me: true }];
  if (hit.me) return cur.flatMap(r => (r.k !== k ? [r] : r.n > 1 ? [{ ...r, n: r.n - 1, me: false }] : []));
  return cur.map(r => (r.k === k ? { ...r, n: r.n + 1, me: true } : r));
}

const withIds = (s: Seed): Chat => ({ ...s, ...(s.group ? {} : { peer: sampleUser(s.pf, s.id) }), msgs: s.msgs.map((m, i) => ({ ...m, id: `${s.id}-${i + 1}` })) });

/* Look up sample: two accounts found, one site that will not say, one with no such account. */
const sampleLookup = (h: string, links: LookupState["links"]): LookupState => ({ links, lookup: { handles: [h], ts: Date.now(), summary: "The TikTok account shows the same name, so it is likely theirs. The GitHub account only shares the user name.", hits: [
  { site: "tiktok", name: "TikTok", handle: h, url: `https://www.tiktok.com/@${h}`, state: "found", title: "Alex Rivera", nameMatch: true },
  { site: "github", name: "GitHub", handle: h, url: `https://github.com/${h}`, state: "found", title: `${h} · GitHub`, nameMatch: false },
  { site: "instagram", name: "Instagram", handle: h, url: `https://www.instagram.com/${h}/`, state: "open", title: "", nameMatch: false },
  { site: "x", name: "X", handle: h, url: `https://x.com/${h}`, state: "none", title: "", nameMatch: false }] } });
let lookups: LookupState = { lookup: null, links: [] };
/* Send check sample: holds personal data, money, and insults; offers a safer wording where it can. */
const GUARD_RULES: { kind: string; re: RegExp; why: string; safer: (t: string) => string | null }[] = [
  { kind: "personal", re: /\b(\d[ -]?){9,}\b|password|passport|social security|\bpin\b|address is|i live (at|on)/i,
    why: "it shares personal details with someone you marked to be careful with", safer: () => "I'd rather not share that here." },
  { kind: "money", re: /\b(send|wire|transfer|pay|lend)\b.*(money|\$|€|usd|eur|bitcoin|crypto|gift ?card)/i,
    why: "it agrees to send money", safer: () => "I don't send money to people I haven't met." },
  { kind: "insult", re: /\b(idiot|stupid|moron|loser|shut up)\b/i,
    why: "it may come across as an insult", safer: t => t.replace(/\b(idiot|stupid|moron|loser)\b/gi, "").replace(/\bshut up\b/gi, "please stop").replace(/\s+/g, " ").trim() || null },
];
function sampleGuard(text: string): GuardResult {
  const hits = GUARD_RULES.filter(r => r.re.test(text));
  if (!hits.length) return { hold: false, why: "", kinds: [], safer: null };
  return { hold: true, why: hits[0].why, kinds: hits.map(h => h.kind), safer: hits[0].safer(text) };
}

export function mockBackend(): Backend {
  let chats: Chat[] = [...SEED, CALLS, CLUB, ...MORE_CHATS].map(withIds);
  let modes: Modes = { reach: "all", until: "Until I turn it off", offline: false, softLanding: true };
  /* "Same person?" sample: Sam on WhatsApp and Tomás on Instagram share a photo. */
  const homeClosed: Record<string, number> = {};
  let savedList: Saved[] = [];
  let savedSeq = 0;
  const mockRecap: Recap = { at: Date.now() - 40 * 60_000, summary: "A quiet day: two people are waiting for you and the trip plans moved forward.",
    items: chats.slice(0, 3).map((c, i) => ({ chat: c.id, name: c.name, reply: i === 0,
      line: ["Asked if you're free on Friday evening", "Sent the photos from the weekend", "Shared the new trip dates"][i] })) };
  let dateList: DateNote[] = [{ id: 1, chat: "maya", name: "Maya", what: "Driving exam", day: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10), yearly: false, quote: "my driving exam is on Friday, wish me luck", inDays: 3 }];
  let matchList: MatchAsk[] = [{ id: 1, reason: "Same profile photo",
    a: { chat: "sam", name: "Sam", pf: "wa", photo: photo("men/32") }, b: { chat: "tomas", name: "Tomás", pf: "ig", photo: photo("men/32") } }];
  const bridgeList: Bridge[] = [
    { pf: "wa", up: true }, { pf: "ig", up: true }, { pf: "tt", up: true }, { pf: "tg", up: false, since: "12 min ago" },
  ];
  const listeners = new Set<(e: ServerEvent) => void>();
  let seq = 100;
  let lists: ChatListDef[] = [];
  let me: Me = { name: "You" };
  let keys: KeyInfo[] = [
    { id: "vision", name: "Google Vision API key", help: "Scam check: searches the web for a new person's photo", set: false, fromFile: false },
    { id: "giphy", name: "GIPHY API key", help: "GIF and sticker search", set: true, fromFile: true },
    { id: "tg_id", name: "Telegram api_id", help: "my.telegram.org > API development tools (a number)", set: false, fromFile: false },
    { id: "tg_hash", name: "Telegram api_hash", help: "my.telegram.org > API development tools", set: false, fromFile: false },
  ];
  let ai: AiConfig = {
    provider: "ollama", name: "This computer (Ollama)", url: "http://127.0.0.1:11434", model: "qwen2.5:3b", hasKey: false, local: true, days: 30, size: "medium",
    providers: [
      { id: "ollama", name: "This computer (Ollama)", url: "http://127.0.0.1:11434", model: "qwen2.5:3b", key: false },
      { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", model: "", key: true },
      { id: "custom", name: "Other (OpenAI-compatible address)", url: "", model: "", key: false },
    ],
  };
  let listSeq = 0;
  const abouts: Record<string, ChatAbout> = {};
  const sampleAbout = (chatId: string): string => {
    const c = chats.find(x => x.id === chatId);
    return c?.group ? `A group chat with ${[...new Set(c.msgs.flatMap(m => m.who ?? []))].slice(0, 3).join(", ") || "a few friends"}, mostly about plans and photos.`
      : `One-to-one chat with ${c?.name ?? "someone"}, mostly about meeting up and everyday things.`;
  };
  const aboutOf = (chatId: string): ChatAbout => (abouts[chatId] ??= { text: sampleAbout(chatId), mine: false, at: Date.now() - 86_400_000 });
  /* Auto streak sample: on for every TikTok chat, Mila switched off; Noah got one today. */
  let streakConf: StreakConf = { on: true, at: "21:00", what: "text", texts: ["🔥", "streak!", "hey 👋"], both: false, tz: "Europe/Berlin" };
  let streakChats: Omit<StreakChat, "on">[] = [
    { chat: "lena", name: "Lena", photo: photo("women/26"), mode: "auto", text: null, at: null, last: null },
    { chat: "noah", name: "Noah", photo: photo("men/61"), mode: "on", text: "🔥🔥", at: "20:30", last: new Date().setHours(20, 30, 0, 0) },
    { chat: "mila", name: "Mila", photo: photo("women/52"), mode: "off", text: null, at: null, last: null },
  ];
  const streakState = (): StreakState => ({ conf: { ...streakConf, texts: [...streakConf.texts] },
    chats: streakChats.map(c => ({ ...c, on: c.mode === "auto" ? streakConf.on : c.mode === "on" })) });
  const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const allLists = () => structuredClone(lists);

  const find = (id: string): Chat => {
    const c = chats.find(x => x.id === id);
    if (!c) throw new Error(`No chat ${id}`);
    return c;
  };
  const patch = (id: string, p: Partial<Chat>) => { chats = chats.map(c => (c.id === id ? { ...c, ...p } : c)); };
  const emit = (e: ServerEvent) => listeners.forEach(l => l(e));
  /** The quote a reply carries, built from the message it answers. */
  const quote = (c: Chat, id?: string): ReplyRef | undefined => {
    const o = id ? c.msgs.find(x => x.id === id) : undefined;
    return o ? { id: o.id, who: o.me ? undefined : o.who || c.name, t: o.t, kind: o.media?.kind } : undefined;
  };
  const addMessage = (chatId: string, m: Omit<Message, "id">): Message => {
    const msg: Message = { ...m, id: `${chatId}-${++seq}` };
    const c = find(chatId);
    patch(chatId, { msgs: [...c.msgs, msg], ...(m.sched ? {} : { time: m.at }) });
    return msg;
  };

  const people = mockContacts({ chats: () => chats, add: c => { chats = [...chats, c]; } });
  const photos = mockPhotos({ contact: user => people.contact(user), chats: () => chats, show: (chatId, p) => { patch(chatId, { photo: p }); emit({ type: "chat", chat: structuredClone(find(chatId)) }); } });
  let tags: Record<string, string[]> = { maya: ["judo", "berlin"], sam: ["judo", "gym"], jonas: ["work"], priya: ["work", "berlin"], lena: ["school"] };

  return {
    ...photos.calls,
    listChats: async () => structuredClone(chats),
    getChat: async id => structuredClone(find(id)),
    send: async (chatId, text, pf: Platform, replyTo?: string) =>
      addMessage(chatId, { at: NOW, ts: Date.now(), t: text, me: true, read: false, pf, reply: quote(find(chatId), replyTo) }),
    react: async (chatId, messageId, key) => {
      const msgs = find(chatId).msgs.map(m => (m.id === messageId ? { ...m, reacts: toggleReaction(m.reacts, key) } : m));
      patch(chatId, { msgs });
      const message = msgs.find(m => m.id === messageId);
      /* The server pushes the changed message back; so does the mock, and the app replaces the one it shows. */
      if (message) emit({ type: "message", chatId, message: structuredClone(message) });
    },
    vote: async (chatId, messageId, answers) => {
      const msgs = find(chatId).msgs.map(m => (m.id === messageId && m.poll ? { ...m, poll: withVote(m.poll, answers) } : m));
      patch(chatId, { msgs });
      const message = msgs.find(m => m.id === messageId);
      if (message) emit({ type: "message", chatId, message: structuredClone(message) });
    },
    ...people,
    contact: async user => photos.withPhotos(await people.contact(user)),
    setContact: async (user, patch) => photos.withPhotos(await people.setContact(user, patch)),
    setAccountMute: async (user, account, muted) => photos.withPhotos(await people.setAccountMute(user, account, muted)),
    link: async (user, other) => photos.withPhotos(await people.link(user, other)),
    forward: async (chatId, msgId, pf) => {
      const o = chats.flatMap(c => c.msgs).find(m => m.id === msgId);
      if (!o || o.deleted || o.poll) throw new Error(o?.poll ? "Polls can't be forwarded" : "That message is gone");
      return addMessage(chatId, { at: NOW, ts: Date.now(), t: o.t, media: o.media, preview: o.preview, clip: o.clip, me: true, read: false, pf: pf ?? find(chatId).pf });
    },
    schedule: async (chatId, text, at) => addMessage(chatId, { at, t: text, me: true, sched: true }),
    speechConfig: async () => ({ cloud: false, url: "", model: "", hasKey: false, onServer: true, ready: true }),
    setSpeechConfig: async p => ({ cloud: !!p.cloud, url: p.url ?? "", model: p.model ?? "", hasKey: !!p.key, onServer: true, ready: true }),
    dictate: async () => ({ text: "This is what you said.", raw: "um this is what you said", tidied: true, lang: "en" }),
    callLink: async () => "https://t.me/telegram",
    transcript: (chatId, messageId, as) => mockTranscript(emit, chatId, messageId, as),
    typing: async () => undefined,
    showTyping: async (_c, ask) => Date.now() + ask.secs * 1000,
    typingShow: async () => null,
    suggestTyping: async text => { const secs = Math.min(600, 8 + Math.round(text.length / 2)); return { secs, pauses: secs > 20 ? [[Math.round(secs * 0.3), Math.round(secs * 0.42)], [Math.round(secs * 0.66), Math.round(secs * 0.74)]] : [], why: "From the length of the message", ai: false }; },
    stopTyping: async () => undefined,
    unschedule: async (chatId, msgId) => { chats = chats.map(c => (c.id === chatId ? { ...c, msgs: c.msgs.filter(m => m.id !== msgId) } : c)); },
    markRead: async chatId => { patch(chatId, { unread: 0 }); },
    setMuted: async (chatId, muted) => { patch(chatId, { muted }); },
    setArchived: async (chatId, archived) => { patch(chatId, { archived }); },
    setPriority: async (chatId, prio) => { patch(chatId, { prio }); },
    setChatFlags: async (chatId, { trust, ...flags }) => {
      patch(chatId, { ...flags, ...(trust ? { trust: trust === "none" ? undefined : trust } : {}) });
    },
    emergencies: async () => [{ id: 1, chat: "irina", name: "Irina", pf: "wa", ts: Date.now() - 3_600_000, reason: "Her mother fell and is going to hospital", quote: "mom fell, we are going to the hospital, call me", handled: false }],
    handleEmergency: async chatId => { patch(chatId, { flag: undefined }); },
    lists: async () => allLists(),
    createList: async (name, ids) => { lists = [...lists, { id: String(++listSeq), name: name.trim(), chats: ids }]; return allLists(); },
    updateList: async (listId, p) => { lists = lists.map(l => (l.id === listId ? { ...l, ...p } : l)); return allLists(); },
    deleteList: async listId => { lists = lists.filter(l => l.id !== listId); return allLists(); },
    me: async () => ({ ...me }),
    setMyPhoto: async photo => { me = { ...me, photo: URL.createObjectURL(photo) }; return { ...me }; },
    removeMyPhoto: async () => { me = { name: me.name, about: me.about }; return { ...me }; },
    askAi: async question => {
      const id = `ai-${Date.now()}`;
      const words = `On this sample data: "${question}" would be answered by the AI on your computer.`.split(" ");
      words.forEach((w, i) => window.setTimeout(() => emit({ type: "ai", id, text: (i ? " " : "") + w, done: false }), 60 * i));
      window.setTimeout(() => emit({ type: "ai", id, done: true, read: `Read ${chats.reduce((n, c) => n + c.msgs.length, 0)} messages in ${chats.length} chats` }), 60 * words.length);
      return id;
    },
    keys: async () => keys.map(k => ({ ...k })),
    setKeys: async c => {
      keys = keys.map(k => k.id in c ? { ...k, set: !!c[k.id].trim(), fromFile: false } : k);
      return keys.map(k => ({ ...k }));
    },
    aiConfig: async () => ({ ...ai }),
    setAiConfig: async c => {
      const p = ai.providers.find(x => x.id === c.provider);
      if (!p) throw new Error("Unknown provider");
      const same = ai.provider === c.provider;
      ai = { ...ai, provider: p.id, name: p.name, url: c.url || p.url, model: c.model, local: p.id === "ollama", hasKey: c.removeKey ? false : !!c.key || (same && ai.hasKey),
        days: c.days ?? ai.days, size: c.size ?? ai.size };
      return { ...ai };
    },
    aiModels: async () => (ai.local ? ["qwen2.5:3b", "llama3.2:3b"] : ["sample-model-small", "sample-model-large"]),
    myApps: async () => [{ pf: "wa", name: "You", handle: "+1 555 0100" }],
    copyMe: async () => ({ ...me }),
    createGroup: async (_pf, name) => { const id = `g-${Date.now()}`; chats.unshift({ id, name: name || "New group", pf: "wa", group: true, msgs: [] } as unknown as Chat); return id; },
    searchGifs: async (q, stickers) => SAMPLE_GIFS.filter(g => !q || g.title.toLowerCase().includes(q.toLowerCase())).map(g => ({ ...g, sticker: stickers })),
    chatAbout: async chatId => ({ ...aboutOf(chatId) }),
    setChatAbout: async (chatId, text) => { abouts[chatId] = { text, mine: !!text, at: text ? Date.now() : 0 }; return { ...abouts[chatId] }; },
    writeChatAbout: async chatId => {
      await new Promise(r => window.setTimeout(r, 900));
      return { ...(abouts[chatId] = { text: sampleAbout(chatId), mine: false, at: Date.now() }) };
    },
    chatTags: async () => structuredClone(tags),
    setChatTags: async (chatId, next) => { tags = { ...tags, [chatId]: next }; return next; },
    translate: async (text, to) => ({ text: `(${to}) ${text}`, from: "" }),
    stickerTags: async () => ({ total: 0, tagged: 0, failed: 0, working: false, ready: true }),
    startStickerTags: async () => ({ total: 0, tagged: 0, failed: 0, working: false, ready: true }),
    stopStickerTags: async () => ({ total: 0, tagged: 0, failed: 0, working: false, ready: true }),
    searchMyStickers: async () => ({ stickers: [], tagged: 0 }),
    seenStickers: async () => chats.flatMap(c => c.msgs).filter(m => !m.me && m.media?.kind === "sticker")
      .map(m => ({ id: m.id, src: m.media!.src, w: m.media!.w ?? 160, h: m.media!.h ?? 160, msg: m.id })),
    sendSeenSticker: async (chatId, msgId, _pf, replyTo) => {
      const md = chats.flatMap(c => c.msgs).find(m => m.id === msgId)?.media;
      if (md?.kind !== "sticker") throw new Error("That sticker is gone");
      const m: Message = { id: `stk-${Date.now()}`, at: "now", t: "", me: true, media: { ...md }, reply: quote(find(chatId), replyTo) };
      chats.find(c => c.id === chatId)?.msgs.push(m);
      return m;
    },
    savedStickers: async () => kept,
    saveSticker: async msgId => {
      const md = chats.flatMap(c => c.msgs).find(m => m.id === msgId)?.media;
      if (md?.kind !== "sticker") throw new Error("That message is not a sticker");
      return (kept = [{ id: msgId, src: md.src, w: md.w ?? 160, h: md.h ?? 160 }, ...kept.filter(k => k.id !== msgId)]);
    },
    removeSavedSticker: async sid => (kept = kept.filter(k => k.id !== sid)),
    sendSavedSticker: async (chatId, sid, _pf, replyTo) => {
      const k = kept.find(x => x.id === sid);
      if (!k) throw new Error("That sticker is not saved any more");
      const m: Message = { id: `stk-${Date.now()}`, at: "now", t: "", me: true, media: { kind: "sticker", src: k.src, w: k.w, h: k.h }, reply: quote(find(chatId), replyTo) };
      chats.find(c => c.id === chatId)?.msgs.push(m);
      return m;
    },
    gifFavorites: async () => gifFavs,
    addGifFavorite: async g => (gifFavs = [g, ...gifFavs.filter(f => f.id !== g.id)]),
    removeGifFavorite: async gif => (gifFavs = gifFavs.filter(f => f.id !== gif)),
    sendPoll: async (chatId, q, opts, multi) => {
      const m: Message = { id: `poll-${Date.now()}`, at: "now", ts: Date.now(), t: "", me: true,
        poll: { q, multi, voters: 0, opts: opts.map((t, i) => ({ id: `o${i + 1}`, t, n: 0 })) } };
      chats.find(c => c.id === chatId)?.msgs.push(m);
      return m;
    },
    sendFile: async (chatId, file, o) => {
      const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "file";
      const m: Message = { id: `file-${Date.now()}`, at: "now", ts: Date.now(), t: o.text ?? "", me: true,
        media: { kind, src: URL.createObjectURL(file), mime: file.type, w: o.w, h: o.h, name: o.name, size: file.size }, reply: quote(find(chatId), o.replyTo) };
      chats.find(c => c.id === chatId)?.msgs.push(m);
      return m;
    },
    sendVoice: async (chatId, audio, o) => {
      const m: Message = { id: `voice-${Date.now()}`, at: "now", ts: Date.now(), t: "", me: true,
        media: { kind: "voice", src: URL.createObjectURL(audio), mime: audio.type, dur: o.dur, wave: o.wave }, reply: quote(find(chatId), o.replyTo) };
      chats.find(c => c.id === chatId)?.msgs.push(m);
      return m;
    },
    sendGif: async (chatId, gif, title, replyTo) => {
      const m: Message = { id: `gif-${Date.now()}`, at: "now", t: "", me: true, media: { kind: "sticker", src: `https://media.giphy.com/media/${gif}/giphy.webp`, w: 200, h: 200, name: title }, reply: quote(find(chatId), replyTo) };
      chats.find(c => c.id === chatId)?.msgs.push(m);
      return m;
    },
    editMe: async p => { me = { ...me, ...(p.name !== undefined ? { name: p.name.trim() } : {}), ...(p.about !== undefined ? { about: p.about.trim() || undefined } : {}) }; return { ...me }; },
    block: async (chatId, _scope: BlockScope) => { chats = chats.filter(c => c.id !== chatId); },
    unblock: async () => { /* the sample chat comes back through Undo */ },
    getModes: async () => ({ ...modes }),
    setModes: async p => { modes = { ...modes, ...p }; return { ...modes }; },
    bridges: async () => bridgeList.map(b => ({ ...b })),
    connectStart: async () => { throw new Error("Connecting an app needs your own server"); },
    connectWait: async () => { throw new Error("Connecting an app needs your own server"); },
    /* Scam check: Alex is the sample new person, with a photo found on Pinterest. Trusted or hidden people leave Home. */
    lookup: async () => lookups, runLookup: async (_c, handle) => (lookups = sampleLookup(handle ?? "alex.rivera", lookups.links)),
    linkAccount: async (_c, url) => { const h = lookups.lookup?.hits.find(x => x.url === url); return (lookups = { ...lookups, links: h ? [...lookups.links, { site: h.name, handle: h.handle, url, title: h.title }] : lookups.links }); },
    unlinkAccount: async (_c, url) => (lookups = { ...lookups, links: lookups.links.filter(x => x.url !== url) }),
    scamCheck: async chatId => ({ new: chatId === "alex", check: chatId === "alex" ? SAMPLE_CHECK : null, canSearch: true }),
    newPeople: async () => [{ chat: "alex", check: SAMPLE_CHECK }]
      .filter(p => { const c = chats.find(x => x.id === p.chat); return !!c && c.trust !== "trusted" && !c.scamHidden; }),
    guard: async (_chatId, text) => { await new Promise(r => setTimeout(r, 500)); return sampleGuard(text); },
    recap: async () => ({ recap: mockRecap, working: false, closed: { ...homeClosed } }),
    refreshRecap: async () => ({ recap: { ...mockRecap, at: Date.now() }, working: false, closed: { ...homeClosed } }),
    closeHome: async (key, until) => { if (until > 0) homeClosed[key] = until; else delete homeClosed[key]; return { ...homeClosed }; },
    saved: async () => [...savedList],
    saveFor: async (chat, url) => { if (!savedList.some(x => x.chat === chat && x.url === url)) savedList = [...savedList, { id: ++savedSeq, chat, url, ts: Date.now() }]; return [...savedList]; },
    removeSaved: async id => { savedList = savedList.filter(x => x.id !== id); return [...savedList]; },
    dates: async () => dateList.map(d => ({ ...d })),
    removeDate: async dateId => { dateList = dateList.filter(d => d.id !== dateId); },
    matches: async () => matchList.map(m => ({ ...m, a: { ...m.a }, b: { ...m.b } })),
    answerMatch: async matchId => { matchList = matchList.filter(m => m.id !== matchId); },
    runScamCheck: async chatId => {
      await new Promise(r => setTimeout(r, 900));
      if (find(chatId).group) throw new Error("Only one-to-one chats can be checked");
      return chatId === "alex" ? { ...SAMPLE_CHECK, at: Date.now() }
        : { score: 0, level: "low", signs: [], sources: [], entities: [], photo: "searched", at: Date.now() };
    },
    streak: async () => streakState(),
    setStreak: async p => {
      if (p.at !== undefined && !HHMM.test(p.at)) throw new Error("PUT /streak failed: 400 Time must be HH:MM");
      if (p.texts && (!p.texts.length || p.texts.length > 20 || p.texts.some(t => !t.trim() || t.length > 200)))
        throw new Error("PUT /streak failed: 400 Keep 1 to 20 messages, each up to 200 characters");
      streakConf = { ...streakConf, ...p };
      return streakState();
    },
    setChatStreak: async (chatId, ch) => {
      if (ch.at !== null && !HHMM.test(ch.at)) throw new Error("PUT /streak failed: 400 Time must be HH:MM");
      if (ch.text !== null && (!ch.text.trim() || ch.text.length > 200)) throw new Error("PUT /streak failed: 400 Message must be 1 to 200 characters");
      if (!streakChats.some(c => c.chat === chatId)) throw new Error("PUT /streak failed: 404 Not a TikTok chat");
      streakChats = streakChats.map(c => (c.chat === chatId ? { ...c, ...ch } : c));
      return streakState();
    },
    messageInfo: async () => { throw new Error("Message info needs your own server"); },
    pushKey: async () => { throw new Error("Push needs your own server"); },
    pushSubscribe: async () => {},
    pushUnsubscribe: async () => {},
    clip: async () => { throw new Error("Playing videos needs your own server"); },
    connectSubmit: async () => { throw new Error("Connecting an app needs your own server"); },
    connectCancel: async () => {},
    subscribe(onEvent) {
      listeners.add(onEvent);
      /* Maya is typing in the sample scene; the event says so the way the server would. */
      const t = setTimeout(() => onEvent({ type: "typing", chatId: "maya", typing: true }), 0);
      return () => { clearTimeout(t); listeners.delete(onEvent); };
    },
  };
}
