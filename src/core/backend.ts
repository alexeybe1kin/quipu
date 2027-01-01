import { currentConn } from "./conn";
import type { ChatAbout, LookupState, DateNote, TypingAsk, TypingPlan, SpeechConfig, SpeechChange, Dictated, Heard, SavedSticker, StickerSearch, StickerTagStatus, ScamCheck, GuardResult, CheckState, NewPerson, MatchAsk, RecapState, Saved, BlockScope, Bridge, Chat, ChatListDef, Clip, Contact, MessageInfo, ContactCandidate, SavedContact, LoginStep, Message, Modes, Platform, ServerEvent, Me, AppMe, AiChange, AiConfig, AiTurn, Gif, KeyInfo, ChatFlags, EmergencyEntry, StreakState, StreakConf, StreakChatChange } from "./types";

/**
 * Everything the UI asks of the outside world goes through this interface.
 * Two implementations:
 *   - mockBackend   (src/core/mock.ts)    sample data, runs with no server
 *   - serverBackend (src/core/server.ts)  social-core HTTP + WebSocket on the home server
 * The UI never imports either directly; it calls getBackend().
 */
export interface Backend {
  listChats(): Promise<Chat[]>;
  getChat(id: string): Promise<Chat>;
  /** `replyTo`: id of the message this one answers. */
  send(chatId: string, text: string, pf: Platform, replyTo?: string): Promise<Message>;
  /** Sends a copy of message `msgId` (from any chat) into `chatId`; `pf` picks the app in a merged chat. */
  forward(chatId: string, msgId: string, pf?: Platform): Promise<Message>;
  /** Add the owner's emoji under a message, or take it away if it is already there. */
  react(chatId: string, messageId: string, key: string): Promise<void>;
  vote(chatId: string, messageId: string, answers: string[]): Promise<void>;
  /** Your one-to-one chat with an account, or null when there is none yet. */
  dmWith(user: string): Promise<string | null>;
  contact(user: string): Promise<Contact>;
  setContact(user: string, patch: { muted?: boolean; name?: string }): Promise<Contact>;
  /** Photos the owner adds to a person (an image, already small). The first one becomes the main picture. */
  addPersonPhoto(user: string, photo: Blob): Promise<Contact>;
  /** Which added photo is the main picture; null shows the one from their app. */
  setMainPhoto(user: string, id: number | null): Promise<Contact>;
  removePersonPhoto(user: string, id: number): Promise<Contact>;
  /** An account's own mute; null follows the person. */
  setAccountMute(user: string, account: string, muted: boolean | null): Promise<Contact>;
  /** Everyone saved in the apps' and the phone's address books, also people without a chat. */
  savedContacts(): Promise<SavedContact[]>;
  /** Replaces the phone's address book on the server; an empty list forgets it. */
  setPhoneContacts(contacts: { name: string; phone: string }[]): Promise<void>;
  linkCandidates(user: string): Promise<ContactCandidate[]>;
  /** The person a pasted phone number or profile link points at, looked up on that app. With `pf`, `q` is their
   *  user name or number on that app. */
  findPerson(q: string, pf?: Platform): Promise<ContactCandidate>;
  /** Your chat with the account `other` (made on its app if there is none; nothing is sent), now linked to `user`. */
  startChat(user: string, other: string): Promise<Chat>;
  link(user: string, other: string): Promise<Contact>;
  unlink(account: string): Promise<void>;
  /** `typing`: the other person sees you typing for that long before it goes out. */
  /** `delay` [min, max] seconds: only with a `when:` time, a wait after it happens (a range picks a random time). */
  schedule(chatId: string, text: string, at: string, typing?: TypingAsk, delay?: [number, number]): Promise<Message>;
  /** Cancels a scheduled message before it goes out. */
  unschedule(chatId: string, msgId: string): Promise<void>;
  /** You are writing in this chat (or stopped). Ignored while you appear offline. */
  typing(chatId: string, on: boolean): Promise<void>;
  /** Shows "typing…" with no message; answers when it ends (Unix ms). `typingShow` reads it, null when none runs. */
  showTyping(chatId: string, ask: TypingAsk): Promise<number | null>;
  typingShow(chatId: string): Promise<number | null>;
  /** How long typing should show for this message and where it pauses, judged from its length and what it says. */
  suggestTyping(text: string): Promise<TypingPlan>;
  stopTyping(chatId: string): Promise<void>;
  /** Speech to text: its settings, a dictated recording made into clean text, the words of a voice message. */
  speechConfig(): Promise<SpeechConfig>;
  setSpeechConfig(p: SpeechChange): Promise<SpeechConfig>;
  dictate(audio: Blob, lang?: string): Promise<Dictated>;
  /** Its words come as "transcript" events while it is heard, and whole at the end. `as`: hear it (again) in this language. */
  transcript(chatId: string, msgId: string, as?: string): Promise<Heard>;
  markRead(chatId: string, sendReceipt: boolean): Promise<void>;
  setMuted(chatId: string, muted: boolean): Promise<void>;
  setArchived(chatId: string, archived: boolean): Promise<void>;
  setPriority(chatId: string, prio: number): Promise<void>;
  /** AI may read it, may reach you in modes, read receipts off, trust, scam check hidden on Home. */
  setChatFlags(chatId: string, flags: ChatFlags): Promise<void>;
  /** The emergency log (newest first), and marking a chat's emergencies handled. */
  emergencies(): Promise<EmergencyEntry[]>;
  handleEmergency(chatId: string): Promise<void>;
  /** The owner's chat lists; every change answers with all of them. */
  lists(): Promise<ChatListDef[]>;
  createList(name: string, chats: string[]): Promise<ChatListDef[]>;
  updateList(id: string, patch: { name?: string; chats?: string[] }): Promise<ChatListDef[]>;
  deleteList(id: string): Promise<ChatListDef[]>;
  /** The owner's name and photo. */
  me(): Promise<Me>;
  /** Sets the owner's photo (an image, already small); answers with the new profile. */
  setMyPhoto(photo: Blob): Promise<Me>;
  removeMyPhoto(): Promise<Me>;
  /** Changes your name and/or About line. */
  editMe(patch: { name?: string; about?: string }): Promise<Me>;
  /** Your name and photo on each linked app. */
  myApps(): Promise<AppMe[]>;
  /** Takes your name and photo from that app. */
  copyMe(pf: Platform): Promise<Me>;
  /** Asks the AI chosen in Settings > AI about your messages; the answer streams as "ai" events with the returned id. */
  askAi(question: string, history: AiTurn[], skip: string[]): Promise<string>;
  /** Which model answers Ask AI, and changing it (an empty or missing key keeps the saved one for the same provider). */
  aiConfig(): Promise<AiConfig>;
  setAiConfig(change: AiChange): Promise<AiConfig>;
  /** Service keys (Vision, GIPHY, Telegram): which are set, and saving new ones ({ id: value }, "" removes). */
  keys(): Promise<KeyInfo[]>;
  setKeys(change: Record<string, string>): Promise<KeyInfo[]>;
  /** The models the saved provider offers. */
  aiModels(): Promise<string[]>;
  /** Makes a group on that app with the people of these one-to-one chats; returns the new chat's id. */
  createGroup(pf: Platform, name: string, chats: string[]): Promise<string>;
  /** GIPHY: search (trending when `q` is empty), favourites kept on the server, and sending one into a chat. */
  searchGifs(q: string, stickers: boolean, offset: number): Promise<Gif[]>;
  gifFavorites(): Promise<Gif[]>;
  addGifFavorite(g: Gif): Promise<Gif[]>;
  removeGifFavorite(id: string): Promise<Gif[]>;
  sendGif(chatId: string, id: string, title: string, replyTo?: string): Promise<Message>;
  /** The owner's tags per chat id, and replacing one chat's tags (answers them as kept). */
  chatTags(): Promise<Record<string, string[]>>;
  setChatTags(chatId: string, tags: string[]): Promise<string[]>;
  /** A chat's description for the AI; saving the owner's own text (empty = the AI writes it again); having the AI write one now. */
  chatAbout(chatId: string): Promise<ChatAbout>;
  setChatAbout(chatId: string, text: string): Promise<ChatAbout>;
  writeChatAbout(chatId: string): Promise<ChatAbout>;
  /** A text in another language (`to`: a language code), by the AI model; `from` is the language it was in ("" when unknown). */
  translate(text: string, to: string): Promise<{ text: string; from: string }>;
  /** Tags on your stickers: the progress, start tagging (and keep tagging new ones), stop. */
  stickerTags(): Promise<StickerTagStatus>;
  startStickerTags(): Promise<StickerTagStatus>;
  stopStickerTags(): Promise<StickerTagStatus>;
  /** Your stickers that fit the typed words. */
  searchMyStickers(q: string): Promise<StickerSearch>;
  /** Stickers kept from messages: the list, keeping the sticker of one message, removing one, sending one. */
  savedStickers(): Promise<SavedSticker[]>;
  /** Stickers people sent in your chats (the most sent first); send one by its message. */
  seenStickers(): Promise<SavedSticker[]>;
  sendSeenSticker(chatId: string, msgId: string, pf?: Platform, replyTo?: string): Promise<Message>;
  saveSticker(msgId: string): Promise<SavedSticker[]>;
  removeSavedSticker(id: string): Promise<SavedSticker[]>;
  sendSavedSticker(chatId: string, id: string, pf?: Platform, replyTo?: string): Promise<Message>;
  /** Sends a photo, video, audio or any other file into a chat (the attach button). */
  sendFile(chatId: string, file: Blob, opts: FileOpts): Promise<Message>;
  /** Sends a recording as a voice message; `wave`: its loudness, up to 100 numbers 0..1. */
  sendVoice(chatId: string, audio: Blob, opts: VoiceOpts): Promise<Message>;
  /** Sends a new poll into a chat; `multi` lets people pick several options. */
  sendPoll(chatId: string, q: string, opts: string[], multi: boolean, pf?: Platform): Promise<Message>;
  block(chatId: string, scope: BlockScope): Promise<void>;
  /** Takes a block back, on one app or every app it was on. */
  unblock(chatId: string, pf?: Platform): Promise<void>;
  getModes(): Promise<Modes>;
  setModes(modes: Partial<Modes>): Promise<Modes>;
  bridges(): Promise<Bridge[]>;
  /** Connect an app account: start shows a QR; wait returns when it is scanned or the QR changes. */
  connectStart(pf: Platform, flow?: string): Promise<LoginStep>;
  connectWait(pf: Platform, loginId: string, step?: string): Promise<LoginStep>;
  /** The address that opens the person of a call in their own app, where you can call them. */
  callLink(chatId: string, messageId: string): Promise<string>;
  /** Scam check of a one-to-one chat: the saved result, and running it again. */
  scamCheck(chatId: string): Promise<CheckState>;
  runScamCheck(chatId: string): Promise<ScamCheck>;
  /** Look up: public accounts under the contact's user name (or `handle`), and linking a found one to the contact. */
  lookup(chatId: string): Promise<LookupState>;
  runLookup(chatId: string, handle?: string): Promise<LookupState>;
  linkAccount(chatId: string, url: string): Promise<LookupState>;
  unlinkAccount(chatId: string, url: string): Promise<LookupState>;
  /** Send check for a careful chat: reads what the owner is about to send and says whether to hold it back. */
  guard(chatId: string, text: string): Promise<GuardResult>;
  /** Everyone new (wrote first, you never answered, last two weeks), with their last check. For Home. */
  newPeople(): Promise<NewPerson[]>;
  /** Accounts on different apps that may be one person (same name, photo, or the AI's guess). For Home. */
  matches(): Promise<MatchAsk[]>;
  /** Dates people mentioned that come up in the next 30 days, soonest first. */
  dates(): Promise<DateNote[]>;
  removeDate(id: number): Promise<void>;
  /** same=true links the two accounts on one contact card (their chats stay separate); false never asks again. */
  answerMatch(id: number, same: boolean): Promise<void>;
  /** Home's daily recap (a new one starts when the last is over 3 h old); refreshRecap makes one now. */
  recap(): Promise<RecapState>;
  refreshRecap(): Promise<RecapState>;
  /** Hide a Home card ("recap" or "wait:<chat>") until something newer than `until` (ms); 0 shows it again. */
  closeHome(key: string, until: number): Promise<Record<string, number>>;
  /** Videos saved for people from the Feed; each change returns the whole list. */
  saved(): Promise<Saved[]>;
  saveFor(chatId: string, url: string): Promise<Saved[]>;
  removeSaved(id: number): Promise<Saved[]>;
  /** Auto streak for TikTok: the settings and every TikTok one-to-one chat; each change returns the whole state. */
  streak(): Promise<StreakState>;
  setStreak(patch: Partial<StreakConf>): Promise<StreakState>;
  setChatStreak(chatId: string, change: StreakChatChange): Promise<StreakState>;
  /** When a message was sent, delivered and read. */
  messageInfo(chatId: string, messageId: string): Promise<MessageInfo>;
  /** Fetches (once) the video behind a TikTok or Instagram link, with its caption, counts and top comments. */
  clip(url: string): Promise<Clip>;
  /** Push for closed apps: the server's public key, then this browser's subscription in or out. */
  pushKey(): Promise<string>;
  pushSubscribe(subscription: PushSubscriptionJSON): Promise<void>;
  pushUnsubscribe(endpoint: string): Promise<void>;
  /** Sends what the owner typed into a login form; the answer is the next step. */
  connectSubmit(pf: Platform, loginId: string, step: string, kind: "input" | "cookies", values: Record<string, string>): Promise<LoginStep>;
  connectCancel(pf: Platform, loginId: string): Promise<void>;
  /** Live updates. Returns an unsubscribe function. */
  subscribe(onEvent: (e: ServerEvent) => void): () => void;
}

let current: Backend | null = null;

/** A server (typed on this device, or the one this build came with: core/conn.ts) -> server backend, otherwise the mock. */
/** What goes with a sent file: its name, a caption, a picture's size, and the app to send through. */
export interface FileOpts { name: string; text?: string; w?: number; h?: number; pf?: Platform; replyTo?: string }

export interface VoiceOpts { wave: number[]; dur: number; pf?: Platform; replyTo?: string }

export async function getBackend(): Promise<Backend> {
  if (current) return current;
  const conn = currentConn();
  current = conn
    ? (await import("./server")).serverBackend(conn.url, conn.token || undefined)
    : (await import("./mock")).mockBackend();
  return current;
}
