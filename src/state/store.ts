/* The app store: one state object, immutable updates, read in components with useSyncExternalStore. */
import { useSyncExternalStore } from "react";
import type { Fix } from "../core/fixes";
import type { Bridge, Chat, ChatListDef, Media, Message, Modes, Platform, Me, AiTurn, AiConfig } from "../core/types";

/** UI-only additions to a message: `fresh` plays the grow animation once, `fixes` marks words a starred message corrected. */
export interface MsgView extends Message { fresh?: boolean; fixes?: Fix[] }

/** UI-only additions to a chat (not in the contract): reply app, peeked, suggestions off. */
export interface ChatView extends Omit<Chat, "msgs"> {
  msgs: MsgView[];
  cur?: Platform;
  peeked?: boolean;
  sugOff?: boolean;
}

export type Tab = "chats" | "home" | "ai" | "feed" | "settings" | "profile"; // home, ai and feed: phones only, wide screens have them in the right pane
/** What the right pane shows on wide screens when no chat is open. */
export type Pane = "home" | "ai" | "feed";
/** The middle filter row (All / Unread / Groups), plus the Archived list. */
export type Folder = "all" | "unread" | "groups" | "archived";
export type SortKey = "importance" | "recent" | "unread";
export type SheetKind = "modes" | "person" | "contact" | "row" | "chatmenu" | "sched" | "typing" | "block" | "sort" | "attn" | "apps" | "prios" | "new" | "info" | "list" | "addlist" | "editme" | "memenu" | "group" | "ai" | "fwd" | "check" | "lookup" | "addapp" | "savefor" | "saved";
/** A Settings page: full screen on phones, the right pane on wide screens. `back` is the page Back returns to. */
export type PageKind = "apps" | "modes" | "ai" | "keys" | "lock" | "prios" | "folders" | "list" | "privacy" | "emergency" | "streak" | "streakChat" | "lang" | "speech" | "server" | "size";
export interface PageState { k: PageKind; id?: string; back?: PageKind }
export interface SheetState { k: SheetKind; id?: string; msg?: string }
export interface ToastState { id: number; text: string; undo: boolean }
/** The message menu (Reply, reactions, Copy), opened by right-click, long-press or the bubble's action button. */
export interface MsgMenuState { chatId: string; msgId: string; x: number; y: number }

export interface AppState {
  ready: boolean;
  q: string;            // what is typed in "Search chats"
  chatTags: Record<string, string[]>; // the owner's tags, by chat id
  tab: Tab;
  base: "home" | "chats"; // phones: the bottom bar's screen that AI, Feed, Settings and Profile were opened from
  pane: Pane;
  open: string | null;
  folder: Folder;
  pfOff: Platform[];    // apps switched off in the filter row (none = every app)
  list: string | null;  // the owner's list chosen in the third filter row
  sheet: SheetState | null;
  page: PageState | null;  // the open Settings page
  modes: Modes;
  bridges: Bridge[];
  handled: boolean;     // the emergency was marked handled
  peek: string | null;  // chat open as a peek (no read receipt)
  sort: SortKey;
  summary: boolean;
  emOpen: boolean;      // live capsule open in the Inbox
  newPf: Platform;
  pfMenu: boolean;
  chats: ChatView[];
  lists: ChatListDef[];   // the owner's own chat lists, in chip order
  me: Me;               // the owner's name and photo
  order: string[];      // server order, for "Most recent"
  toast: ToastState | null;
  replyTo: string | null;     // id of the message the composer answers
  msgMenu: MsgMenuState | null;
  viewer: { m: Media; chatId?: string; msgId?: string } | null; // photo or video open full screen, with its message when it came from a chat
  ai: AiTurn[];               // the Ask AI conversation
  aiConf: AiConfig | null;    // which model answers it (Settings > AI); null until loaded
}

/** Everything, with the text in the message box. That text changes with every letter, so useStore() leaves it out:
    a component that shows it asks for it with useDraft(), and only that component redraws while the owner types. */
export interface FullState extends AppState { draft: string }

let state: FullState = {
  ready: false, q: "", chatTags: {}, tab: "chats", base: "chats", pane: "home", open: null, folder: "all", pfOff: [], list: null, sheet: null, page: null,
  modes: { reach: "all", until: "Until I turn it off", offline: false, softLanding: true },
  bridges: [], handled: false, draft: "", peek: null, sort: "importance", summary: false, emOpen: false,
  newPf: "wa", pfMenu: false, chats: [], lists: [], me: { name: "You" }, order: [], toast: null,
  replyTo: null, msgMenu: null, viewer: null, ai: [], aiConf: null,
};

let shared: AppState = state; // what useStore() gives; replaced only when something besides the draft was set
const listeners = new Set<() => void>();

export const getState = (): FullState => state;

export function setState(p: Partial<FullState> | ((s: FullState) => Partial<FullState>)): void {
  const next = typeof p === "function" ? p(state) : p;
  state = { ...state, ...next };
  if (Object.keys(next).some(k => k !== "draft")) shared = state;
  listeners.forEach(l => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useStore(): AppState {
  return useSyncExternalStore(subscribe, () => shared);
}

/** The text in the message box. */
export const useDraft = (): string => useSyncExternalStore(subscribe, () => state.draft);
/** Whether the message box holds any text: redraws on the first letter and when it is emptied, not in between. */
export const useHasDraft = (): boolean => useSyncExternalStore(subscribe, () => !!state.draft);

/** Replace one chat with fn(chat). */
export function updateChat(id: string, fn: (c: ChatView) => ChatView): void {
  setState(s => ({ chats: s.chats.map(c => (c.id === id ? fn(c) : c)) }));
}
