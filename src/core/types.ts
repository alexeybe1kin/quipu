/** Shared data shapes. The UI, the mock backend, the server backend and the Rust cache all use these. */

/** Messaging apps, bridged on the home server (mautrix bridges over Matrix).
 *  "mx" is a plain Matrix room with no bridge (for example the local test server). */
export type Platform = "wa" | "ig" | "tt" | "tg" | "mx";

/** Who can reach you: everyone, do not disturb (urgent + emergencies), never disturb (emergencies only). */
export type Reach = "all" | "dnd" | "never";

/** Why a chat is flagged in the list. em = emergency rated by AI; urg = needs you; wait = AI says they wait;
 *  seen = they saw you read it, no reply; new = new sender; quiet = going quiet. */
export type Flag = "em" | "urg" | "wait" | "seen" | "new" | "quiet";

export type MediaKind = "image" | "video" | "voice" | "audio" | "file" | "sticker" | "gif";

/** A photo, video, voice note, file or sticker. `src`/`thumb` are URLs on the server that need no token
 *  (they carry their own signature), so <img>, <video> and <audio> can load them directly. */
export interface Media {
  kind: MediaKind;
  src: string;
  thumb?: string;      // small image for photos, videos and stickers
  mime?: string;
  w?: number; h?: number;  // pixels, for the bubble's aspect ratio before it loads
  dur?: number;        // milliseconds (video, voice, audio)
  name?: string;       // file name (files)
  size?: number;       // bytes
  wave?: number[];     // voice notes: loudness samples 0..1
}

/** The message this one answers. */
export interface ReplyRef { id: string; who?: string; t: string; kind?: MediaKind }

/** Link preview the sender's app attached. */
export interface LinkPreview { url: string; title?: string; desc?: string; img?: string }

/** Message info: when it was sent, delivered and read (times in ms). */
/** Someone tagged in a message: `label` is how the text names them, `name` how the owner does. */
export interface MsgTag { label: string; user: string; name: string; photo?: string }
export interface MessageInfo {
  me: boolean; at: number;
  status?: "sent" | "delivered" | "read" | "failed"; // your message; none when sent from another device
  sent?: number;   // your message reached the platform
  got?: number;    // their message reached your server
  seen?: number;   // you read their message
  told?: boolean;  // they got your read receipt
  people?: { name: string; photo?: string; delivered?: number; read?: number }[];
}

/** A TikTok or Instagram video the home server fetched: where to play it, its caption, counts and top comments. */
export interface Clip {
  url: string; video: string; text?: string; author?: string;
  likes?: number; commentCount?: number; views?: number;
  comments: { who: string; t: string; likes?: number }[];
}

/** One emoji under a message: how many people, and whether the owner is one of them. */
export interface Reaction { k: string; n: number; me?: boolean }
export interface PollOpt { id: string; t: string; n: number; me?: boolean; who?: string[] } // who: voters, "You" first
export interface Poll { q: string; opts: PollOpt[]; multi?: boolean; voters: number; old?: boolean } // old: arrived as text, no votes here

/** A phone call as the app reported it. Absent fields: that app does not say (WhatsApp only says a call came in). */
export interface Call { kind?: "voice" | "video"; end?: "missed" | "declined" | "ended"; secs?: number }

export interface Message {
  id: string;
  at: string;          // display time from the server ("08:30", "Wed", "Tomorrow 09:00")
  ts?: number;         // sent time, ms since epoch (day dividers)
  t: string;           // text; for media the caption (may be empty)
  me?: boolean;        // sent by the owner
  who?: string;        // sender's name, in group chats
  read?: boolean;      // for my messages: the other side read it
  tick?: "sent" | "delivered" | "failed"; // for my messages: how far it got on the platform
  sched?: boolean;     // scheduled, not sent yet
  pf?: Platform;       // which app it came through, when a person is on several
  media?: Media;
  words?: Heard;       // a recording's words, once the server has written them out
  reply?: ReplyRef;
  preview?: LinkPreview;
  clip?: string;       // a TikTok or Instagram video link the server can fetch and play here
  reacts?: Reaction[];
  uid?: string;        // groups: the sender's account id (tap the name to open your chat with them)
  face?: string;       // groups: the sender's photo
  poll?: Poll;
  call?: Call;         // a phone call in the other app: drawn as a card, `t` keeps the app's own words
  was?: string[];      // earlier versions of an edited message, oldest first
  edited?: boolean;
  tags?: MsgTag[];     // people tagged in the text: a chip with their photo and name replaces `label`
  fwd?: boolean;       // forwarded on the platform: a small "Forwarded" label above the content
  deleted?: boolean;   // deleted by the sender: show "This message was deleted"
  notice?: boolean;    // a line from the app itself (someone joined, "media will load soon"), not from a person
}

export interface Chat {
  id: string;
  name: string;
  peer?: string;       // one-to-one chat: the other person's account id (for their contact card)
  photo?: string;      // avatar URL
  saved?: boolean;     // one-to-one chat: they are in that app's or the phone's address book, so the name is one you gave them
  group?: boolean;     // a group chat: show who wrote each message
  pf: Platform;        // main platform
  pfs?: Platform[];    // every platform this person is on
  rooms?: string[];    // a linked person's chats merged into this one (their old ids)
  prio: number;        // 0-5, owner-set
  label?: string;      // Family, Friends, Work
  time: string;
  unread: number;
  flag?: Flag;
  wait?: string;       // AI state text, e.g. "Waiting 2 h"
  seen?: string;       // "3 h"
  pinned?: boolean;
  muted?: boolean;
  archived?: boolean;  // archived on the phone or here: in the Archived list, not the inbox
  typing?: boolean;
  streak?: number;
  dndPass?: boolean;   // may reach you in Do not disturb
  receipts?: "hold";   // read receipts held for this chat (sample data)
  noReceipts?: boolean; // read receipts off for this chat (saved on the server)
  emReason?: string;    // why the AI rated it an emergency (with flag "em")
  aiOff?: boolean;
  trust?: "trusted" | "careful"; // how much the owner trusts this person; absent = not set
  scamHidden?: boolean;          // the owner closed this person's scam check on Home
  suggest?: string[];  // AI reply suggestions, shown as grey text in the field
  msgs: Message[];
}

/** "Typing…" shown to the other person: for how long, and whether it starts and stops like rewriting. */
/** `pauses`: stretches with no typing, [from, to] in seconds from the start; when given, `rewrite` is not used. */
/** A typing plan the server worked out from a message. `ai` is false when it only went by the length. */
export interface TypingPlan { secs: number; pauses: [number, number][]; why: string; ai: boolean }
export interface TypingAsk { secs: number; rewrite: boolean; pauses?: [number, number][] }

/** Which engine turns sound into text: the one on the server, or a cloud service with the owner's key. */
export interface SpeechConfig { cloud: boolean; url: string; model: string; hasKey: boolean; onServer: boolean; ready: boolean }
export interface SpeechChange { cloud?: boolean; url?: string; model?: string; key?: string; removeKey?: boolean }
/** Dictated speech: cleaned text, what the engine heard word for word, whether the AI tidied it. */
export interface Dictated { text: string; raw: string; tidied: boolean; lang: string }
/** The words of a voice message. */
export interface Heard { text: string; lang: string }

export interface Modes {
  reach: Reach;
  until: string;       // "1 hour" | "Until 08:00" | "Until I turn it off"
  offline: boolean;    // appear offline everywhere
  softLanding: boolean;
}

/** A bridge on the home server. `unlinked`: it runs, but no account is connected yet (offer Connect). */
export interface Bridge { pf: Platform; up: boolean; since?: string; unlinked?: boolean }

/** One step of connecting an app: a QR code (SVG) to scan with the phone, a form to fill in, or done. */
export interface LoginStep {
  id: string; done: boolean; qr?: string;
  step?: string; kind?: "input" | "cookies"; text?: string; fields?: LoginField[];
  site?: string; // cookies: the site to copy them from
}
/** One box of a login form. kind: username, password, 2fa_code, email, phone_number, select, cookie... */
export interface LoginField { id: string; name: string; kind: string; about?: string; required: boolean; options?: string[] }

/** How far a block goes. hide = only in Quipu, the other side is never told. */
export type BlockScope = { kind: "hide" } | { kind: "platform"; pf: Platform } | { kind: "everywhere" };

/** Live events pushed by the server (WebSocket) or the mock. */
export type ServerEvent =
  | { type: "message"; chatId: string; message: Message }   // a known id replaces that message (edit, reaction, delete, media arrived)
  | { type: "typing"; chatId: string; typing: boolean }
  | { type: "read"; chatId: string; messageId: string }
  | { type: "bridge"; bridge: Bridge }
  | { type: "chat"; chat: Chat }
  | { type: "lists"; lists: ChatListDef[] }
  | { type: "me"; me: Me }
  | { type: "ai"; id: string; text?: string; done: boolean; error?: string; read?: string }
  | TranscriptEvent;
/** A voice message being written out: all its words so far (each one replaces the last), then `done`. */
export interface TranscriptEvent { type: "transcript"; chatId: string; messageId: string; text: string; lang: string; done: boolean }

/** The owner: name and photo from their Matrix profile (the same on every device). */
export interface Me { name: string; photo?: string; about?: string }
/** One turn of an Ask AI conversation. `id` ties an answer to its stream; `busy` while it streams. */
/** A model provider Settings > AI offers; `key`: it needs an API key. */
export interface AiProvider { id: string; name: string; url: string; model: string; key: boolean }
/** Which model answers Ask AI. The key itself never leaves the server, only whether one is saved. */
export interface AiConfig { provider: string; name: string; url: string; model: string; hasKey: boolean; local: boolean; days: number; size: "small" | "medium" | "large"; providers: AiProvider[] }
export interface AiChange { provider: string; url?: string; model: string; key?: string; removeKey?: boolean; days?: number; size?: "small" | "medium" | "large" }
export interface AiTurn { role: "user" | "assistant"; content: string; id?: string; busy?: boolean; error?: string; read?: string } // read: which messages an answer is based on
/** What a chat is about, given to the AI as context. The AI writes it until the owner does (`mine`); `at`: when (ms), 0 = not yet. */
export interface ChatAbout { text: string; mine: boolean; at: number }
/** How you appear on one linked app (read only: the bridges cannot change it). */
export interface AppMe { pf: Platform; name: string; photo?: string; handle?: string }

/** One of the owner's own chat lists (Family, Friends, Judo...): a filter chip in the inbox. Kept only in Quipu. */
export interface ChatListDef { id: string; name: string; chats: string[] }

/* ---------- Contacts: one person, several linked accounts ---------- */
export interface ContactAccount {
  user: string; pf: Platform; name: string; photo?: string; photoFull?: string;
  muted: boolean | null; // the account's own mute; null follows the person
  on: boolean;           // the mute that applies now
  chat?: string;         // your one-to-one chat with this account
}
/** A photo the owner added to a person; only Quipu has it. `main`: it stands in for the photo from their app. */
export interface ContactPhoto { id: number; photo: string; photoFull: string; main: boolean }
/** `photo` is the main added photo, else the first account's. `photos`: missing from a server that has no such feature yet. */
export interface Contact { id: number; name: string; photo?: string; photoFull?: string; muted: boolean; accounts: ContactAccount[]; photos?: ContactPhoto[] }
/** Scam check of a one-to-one chat: a 0-100 risk score, the signs behind it and where the photo was found. */
export interface ScamSign { t: string; d: string; w: number }
export interface PhotoSource { url: string; title: string; site: string; full: boolean }
export interface ScamCheck {
  score: number; level: "low" | "mid" | "high"; signs: ScamSign[]; sources: PhotoSource[];
  guess?: string | null; entities: string[];
  /** searched; none = no profile photo; nokey = no Google Vision key on the server; failed = the search failed */
  photo: "searched" | "none" | "nokey" | "failed"; at: number;
  /** the AI read their messages too */
  ai?: boolean;
}
/** `new`: a person who wrote first, recently, and you never answered. `canSearch`: the server can search photos. */
export interface CheckState { new: boolean; check: ScamCheck | null; canSearch: boolean }
/** A new person on Home: their chat and last scam check (null until the server has run one). */
export interface NewPerson { chat: string; check: ScamCheck | null }
/** One side of a "Same person?" question: an account's chat, its name and photo there, and its app. */
export interface MatchSide { chat: string; name: string; pf: Platform; photo: string | null }
/** Two accounts on different apps the server thinks may be one person; `reason` is short English ("Same name"). */
/** Home's daily recap: what happened in the last 24 hours, one line per chat (reply: they wait for you). */
export interface RecapItem { chat: string; name: string; line: string; reply?: boolean }
export interface Recap { at: number; summary: string; items: RecapItem[] }
/** The recap, whether a new one is being made, "noai" or the last error, and the Home cards the owner closed
 *  ("recap" or "wait:<chat>" mapped to the time they were closed up to). */
export interface RecapState { recap: Recap | null; working: boolean; error?: string; closed: Record<string, number> }
/** A video put aside for one person while scrolling the Feed, to send when the conversation fits. */
export interface Saved { id: number; chat: string; url: string; ts: number }
/** One site asked about a user name. `state`: found, none, or open (the site would not say: open the link). */
export interface LookupHit { site: string; name: string; handle: string; url: string; state: "found" | "none" | "open"; title: string; nameMatch: boolean }
export interface Lookup { handles: string[]; hits: LookupHit[]; summary: string; ts: number }
export interface LookupLink { site: string; handle: string; url: string; title: string }
/** The chat's last look up (null: never run) and the accounts the owner linked to the contact. */
export interface LookupState { lookup: Lookup | null; links: LookupLink[] }
/** A date someone mentioned about their own life. `day` is its next occurrence, `inDays` counts from today. */
export interface DateNote { id: number; chat: string; name: string; what: string; day: string; yearly: boolean; quote: string; inDays: number }
export interface MatchAsk { id: number; a: MatchSide; b: MatchSide; reason: string }
/** Someone the owner saved in an app's or the phone's address book. No `chat`: never written to. No `user`: only the phone
 *  knows them, by `phone`. */
export interface SavedContact { name: string; pf?: Platform; user?: string; photo?: string; chat?: string; phone?: string }
/** An account that can be linked to a person; `chat` is missing for someone from an address book with no chat yet.
 *  `handle`: their user name or phone number there, when the app says one. */
export interface ContactCandidate { user: string; pf: Platform; name: string; photo?: string; chat?: string; handle?: string }

/** A GIF or sticker from GIPHY; the app builds its preview from the id (GIPHY's CDN). */
/** A sticker someone sent that the owner kept to send again. */
/** How far the AI got tagging the stickers from your chats (tags are what Search finds them by). */
export interface StickerTagStatus { total: number; tagged: number; failed: number; working: boolean; ready: boolean; error?: string }
/** Your stickers that fit some words; `tagged` is how many stickers have tags at all. */
export interface StickerSearch { stickers: SavedSticker[]; tagged: number }
export interface SavedSticker { id: string; src: string; w: number; h: number; msg?: string } // msg: the message a library sticker came from
export interface Gif { id: string; title: string; w: number; h: number; sticker?: boolean }

/** A service key in Settings > Keys: whether it is set (the value never comes back), and whether it came from the server file. */
export interface KeyInfo { id: string; name: string; help: string; set: boolean; fromFile: boolean }

/** One emergency the AI found, for the emergency log. */
export interface EmergencyEntry { id: number; chat: string; name: string; pf: Platform; ts: number; reason: string; quote: string; handled: boolean }
/* ---------- Auto streak (TikTok): one message a day when the owner has not written by the set time ---------- */
/** The owner's streak settings. `on`: streak on for every TikTok chat by default; `at` "HH:MM" in `tz`;
 *  `what`: one of `texts` at random, or a short line the AI writes (falls back to `texts`); `both`: only while they write too. */
export interface StreakConf { on: boolean; at: string; what: "text" | "ai"; texts: string[]; both: boolean; tz: string }
/** One TikTok one-to-one chat. `mode` auto follows `conf.on`; `text`/`at` null use the global ones; `on` is the effective
 *  state; `last` is when the last streak message went out (ms). */
export interface StreakChat { chat: string; name: string; photo: string | null; mode: "auto" | "on" | "off"; text: string | null; at: string | null; on: boolean; last: number | null }
export interface StreakState { conf: StreakConf; chats: StreakChat[] }
export interface StreakChatChange { mode: "auto" | "on" | "off"; text: string | null; at: string | null }
/** Per-chat switches the server keeps. */
export interface ChatFlags { aiOff?: boolean; dndPass?: boolean; noReceipts?: boolean; trust?: Trust; scamHidden?: boolean }
/** How much the owner trusts a person: not set, trusted (no scam check, no send check), or careful (every message checked before it goes). */
export type Trust = "none" | "trusted" | "careful";
/** The send check for a careful chat: hold = do not send yet; why = one short reason; safer = a kinder or safer wording, if any. */
export interface GuardResult { hold: boolean; why: string; kinds: string[]; safer: string | null }
