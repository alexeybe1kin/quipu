/* App-level actions: loading, live events, toast with Undo, navigation, sheets and modes. */
import { notifyMessage, startNotify } from "./notify";
import { getBackend } from "../core/backend";
import type { Backend } from "../core/backend";
import type { Chat, Modes, Reach, ServerEvent } from "../core/types";
import { PF, PF_KEYS } from "../ui/Icons";
import { DURS, REACH, chatById, held, isWide } from "./selectors";
import { upsertMessage } from "./msgActions";
import { setLists } from "./listActions";
import { aiPiece } from "./aiActions";
import { voiceTextPiece } from "./voiceText";
import { getState, setState, updateChat } from "./store";
import type { ChatView, PageKind, SheetKind, SortKey, Folder, Tab, Pane } from "./store";
import type { Platform } from "../core/types";

const TOAST_MS = 3500;
let undoFn: (() => void) | null = null;
let toastSeq = 0;
let toastTimer: number | undefined;
let started = false;

/** Run a backend call; a failure becomes a toast instead of a silent loss. */
export function call(fn: (b: Backend) => Promise<unknown>): void {
  getBackend().then(fn).catch(() => toast("Couldn't reach your server. Try again"));
}

export function toast(text: string, undo?: () => void): void {
  undoFn = undo || null;
  setState({ toast: { id: ++toastSeq, text, undo: !!undo } });
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => setState({ toast: null }), TOAST_MS);
}

export function undo(): void {
  undoFn?.();
  undoFn = null;
  setState({ toast: null });
}

/* ---------- Loading and live events ---------- */
const fromServer = (c: Chat, old?: ChatView): ChatView =>
  old ? { ...c, cur: old.cur, peeked: old.peeked, sugOff: old.sugOff } : { ...c };

function onEvent(e: ServerEvent): void {
  if (e.type === "typing") updateChat(e.chatId, c => ({ ...c, typing: e.typing }));
  else if (e.type === "read") updateChat(e.chatId, c => ({ ...c, msgs: c.msgs.map(m => (m.id === e.messageId ? { ...m, read: true } : m)) }));
  else if (e.type === "lists") setLists(e.lists);
  else if (e.type === "me") setState({ me: e.me });
  else if (e.type === "ai") aiPiece(e);
  else if (e.type === "transcript") voiceTextPiece(e);
  else if (e.type === "bridge") setState(s => ({ bridges: [...s.bridges.filter(b => b.pf !== e.bridge.pf), e.bridge] }));
  else if (e.type === "chat") setState(s => {
    const old = chatById(s, e.chat.id);
    const merged = new Set((e.chat.rooms ?? []).filter(r => r !== e.chat.id)); // a linked person's other chats fold into this one
    const rest = merged.size ? s.chats.filter(c => !merged.has(c.id)) : s.chats;
    const open = s.open && merged.has(s.open) ? e.chat.id : s.open;
    return { open, chats: old ? rest.map(c => (c.id === e.chat.id ? fromServer(e.chat, old) : c)) : [...rest, fromServer(e.chat)] };
  });
  else if (e.type === "message") {
    const before = chatById(getState(), e.chatId);
    const isNew = !!before && !before.msgs.some(m => m.id === e.message.id);
    updateChat(e.chatId, c => upsertMessage(c, e.message, getState().open === c.id));
    if (isNew && !e.message.me && !e.message.sched) {
      if (getState().open !== e.chatId) updateChat(e.chatId, c => (c.peeked ? { ...c, peeked: false } : c)); // unread again
      readIfWatching(e.chatId);
    }
    const now = isNew ? chatById(getState(), e.chatId) : undefined;
    if (now) notifyMessage(now, e.message);
  }
}

/** A chat the server just answered with, before its live event arrives. */
export const putChat = (chat: Chat): void => onEvent({ type: "chat", chat });

/** A message that lands in the chat you are looking at is read, as in WhatsApp; not while peeking or away. */
const readLater = new Set<string>(); // open chats that got messages while the app was in the background
function readIfWatching(id: string): void {
  const s = getState();
  if (s.open !== id || s.peek === id) return;
  if (document.visibilityState !== "visible") { readLater.add(id); return; }
  readLater.delete(id);
  updateChat(id, x => ({ ...x, unread: 0 }));
  call(b => b.markRead(id, true));
}

/** Coming back to the app with a chat open reads what arrived meanwhile. */
function onVisible(): void {
  const s = getState(), c = chatById(s, s.open);
  if (document.visibilityState !== "visible" || !c || s.peek === c.id) return;
  if (c.unread || readLater.has(c.id)) readIfWatching(c.id);
}

export async function init(): Promise<void> {
  if (started) return;
  started = true;
  try {
    const b = await getBackend();
    const [chats, modes, bridges] = await Promise.all([b.listChats(), b.getModes(), b.bridges()]);
    setState({ ready: true, chats: chats.map(c => fromServer(c)), order: chats.map(c => c.id), modes, bridges });
    b.subscribe(onEvent);
    b.lists().then(setLists, () => toast("Couldn't load your lists"));
    b.chatTags().then(chatTags => setState({ chatTags }), () => { /* search works by name only */ });
    b.me().then(me => setState({ me }), () => { /* keeps "You" with an initial */ });
    document.addEventListener("visibilitychange", onVisible);
    startNotify();
  } catch {
    setState({ ready: true });
    toast("Couldn't reach your server");
  }
}

/* ---------- Navigation and sheets ---------- */
export function openChat(id: string, peek = false): void {
  const s = getState(), c = chatById(s, id);
  if (!c) return;
  const asPeek = peek || held(c, s);
  setState({ open: id, sheet: null, draft: "", replyTo: null, msgMenu: null, pfMenu: false, peek: asPeek ? id : null, ...(isWide() ? {} : { tab: "chats", base: "chats" }) });
  updateChat(id, x => ({ ...x, unread: 0, peeked: asPeek ? true : x.peeked }));
  if (c.unread) call(b => b.markRead(id, !asPeek));
}
export function peek(id: string): void {
  openChat(id, true);
  toast(`Peeking. ${chatById(getState(), id)?.name} doesn't see that you read`);
}
export const peekNext = () => { setState({ sheet: null }); toast("Next time you open this chat it opens as a peek"); };
export function sendSeen(): void {
  const s = getState(), c = chatById(s, s.open);
  if (!c) return;
  setState({ peek: null, sheet: null });
  updateChat(c.id, x => ({ ...x, peeked: false }));
  call(b => b.markRead(c.id, true));
  toast(`${c.name} now sees that you read it`);
}
export const back = () => setState({ open: null, peek: null, replyTo: null, msgMenu: null });
export const goTab = (t: Tab) => setState(s => ({ tab: t, open: isWide() ? s.open : null, ...(t === "home" || t === "chats" ? { base: t } : {}) }));
/** Phones: from AI, Settings or Profile back to Home or Chats, whichever they were opened from. */
export const goBase = () => goTab(getState().base);
/** Wide screens: shows Home or AI in the right pane (closing the open chat). */
export const goPane = (p: Pane) => setState({ pane: p, open: null, peek: null, replyTo: null, msgMenu: null });
/** Opens AI: the right pane on wide screens, the AI screen on phones. */
export const showAi = () => (isWide() ? goPane("ai") : goTab("ai"));
export const setFolder = (f: Folder) => setState({ folder: f });
/** Switches one app on or off in the filter row; switching off the last one turns every app back on. */
export const togglePf = (pf: Platform) => setState(s => {
  const off = s.pfOff.includes(pf) ? s.pfOff.filter(p => p !== pf) : [...s.pfOff, pf];
  return { pfOff: PF_KEYS.every(p => off.includes(p)) ? [] : off };
});
/** Chooses one of the owner's lists, or none (tapping the chosen one again). */
export const setList = (id: string) => setState(s => ({ list: s.list === id ? null : id }));
export const openSheet = (k: SheetKind, id?: string, msg?: string) => setState({ sheet: { k, id, msg } });
/** Closes the sheet; with no sheet open, a Settings page that has a parent (or any page on a phone) goes back. */
export const closeSheet = () => setState(s => (s.sheet ? { sheet: null } : s.page && (s.page.back || !isWide()) ? { page: s.page.back ? { k: s.page.back } : null } : {}));
/** Opens a Settings page (and the Settings tab). */
export const openPage = (k: PageKind, id?: string, back?: PageKind) => setState({ tab: "settings", page: { k, id, back }, open: null, sheet: null });
export const closePage = () => setState(s => ({ page: s.page?.back ? { k: s.page.back } : null }));
export const toggleEm = () => setState(s => ({ emOpen: !s.emOpen }));
export const toggleSummary = () => setState(s => ({ summary: !s.summary }));
export const setSort = (v: SortKey) => setState({ sort: v, sheet: null });
export const setNewPf = (v: Platform) => setState({ newPf: v });
export const togglePfMenu = () => setState(s => ({ pfMenu: !s.pfMenu }));
export const closePfMenu = () => setState({ pfMenu: false });

/** Escape closes the innermost thing: photo viewer, message menu, platform column, sheet, reply, then the open chat. */
export function escape(): void {
  const s = getState();
  if (s.viewer) setState({ viewer: null });
  else if (s.msgMenu) setState({ msgMenu: null });
  else if (s.pfMenu) setState({ pfMenu: false });
  else if (s.sheet) setState({ sheet: null });
  else if (s.page && s.tab === "settings") closePage();
  else if (s.replyTo) setState({ replyTo: null });
  else setState({ open: null, peek: null });
}

/* ---------- Modes ---------- */
function setModes(p: Partial<Modes>): void {
  setState(s => ({ modes: { ...s.modes, ...p } }));
  call(b => b.setModes(p));
}
export function setReach(r: Reach): void {
  setModes(r === "all" ? { reach: r, until: DURS[2] } : { reach: r });
  toast(r === "all" ? "Everyone can reach you" : `${REACH[r].name}: ${REACH[r].desc.toLowerCase()} come through`);
}
export const setUntil = (v: string) => setModes({ until: v });
export const setOffline = (off: boolean) => setModes({ offline: off });
export const toggleSoft = () => setModes({ softLanding: !getState().modes.softLanding });
export function endModes(): void {
  setModes({ reach: "all", offline: false });
  setState({ sheet: null });
  toast(getState().modes.softLanding ? "Modes ended. Soft landing: nobody sees you back until you answer" : "Modes ended");
}

/* ---------- Emergency, bridges ---------- */
/** Marks a chat's emergency handled: off Home and the pinned bar here, and on the server (the log keeps it). */
export function handleEmergency(id: string, note?: string): void {
  const c = getState().chats.find(x => x.id === id);
  updateChat(id, x => ({ ...x, flag: undefined, emReason: undefined }));
  call(b => b.handleEmergency(id));
  toast(note ?? `${c?.name ?? "Emergency"} marked handled`);
}
export function fixBridge(pf: Platform): void {
  setState(s => ({ bridges: s.bridges.map(b => (b.pf === pf ? { ...b, up: true } : b)) }));
  toast(`${PF[pf].name} reconnected. 2 late messages arrived`);
}
