/* App-level actions: loading, live events, toast with Undo, navigation, sheets and modes. */
import { getBackend } from "../core/backend";
import type { Backend } from "../core/backend";
import type { Chat, Modes, Reach, ServerEvent } from "../core/types";
import { PF } from "../ui/Icons";
import { DURS, REACH, chatById, held, isWide } from "./selectors";
import { getState, setState, updateChat } from "./store";
import type { ChatView, SheetKind, SortKey, Folder, Tab } from "./store";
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
  else if (e.type === "bridge") setState(s => ({ bridges: [...s.bridges.filter(b => b.pf !== e.bridge.pf), e.bridge] }));
  else if (e.type === "chat") setState(s => {
    const old = chatById(s, e.chat.id);
    return { chats: old ? s.chats.map(c => (c.id === e.chat.id ? fromServer(e.chat, old) : c)) : [...s.chats, fromServer(e.chat)] };
  });
  else if (e.type === "message") updateChat(e.chatId, c => {
    if (c.msgs.some(m => m.id === e.message.id)) return c;
    const open = getState().open === c.id;
    return { ...c, msgs: [...c.msgs, e.message], time: e.message.sched ? c.time : e.message.at,
      unread: open || e.message.me ? c.unread : c.unread + 1,
      typing: e.message.me ? c.typing : false }; // their message arrived, so they stopped typing
  });
}

export async function init(): Promise<void> {
  if (started) return;
  started = true;
  try {
    const b = await getBackend();
    const [chats, modes, bridges] = await Promise.all([b.listChats(), b.getModes(), b.bridges()]);
    setState({ ready: true, chats: chats.map(c => fromServer(c)), order: chats.map(c => c.id), modes, bridges });
    b.subscribe(onEvent);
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
  setState({ open: id, sheet: null, draft: "", pfMenu: false, peek: asPeek ? id : null, tab: isWide() ? s.tab : "chats" });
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
export const back = () => setState({ open: null, peek: null });
export const goTab = (t: Tab) => setState(s => ({ tab: t, open: isWide() ? s.open : null }));
export const setFolder = (f: Folder) => setState({ folder: f });
export const openSheet = (k: SheetKind, id?: string) => setState({ sheet: { k, id } });
export const closeSheet = () => setState({ sheet: null });
export const toggleEm = () => setState(s => ({ emOpen: !s.emOpen }));
export const toggleSummary = () => setState(s => ({ summary: !s.summary }));
export const setSort = (v: SortKey) => setState({ sort: v, sheet: null });
export const setNewPf = (v: Platform) => setState({ newPf: v });
export const togglePfMenu = () => setState(s => ({ pfMenu: !s.pfMenu }));
export const closePfMenu = () => setState({ pfMenu: false });

/** Escape closes the innermost thing: platform column, then sheet, then the open chat. */
export function escape(): void {
  const s = getState();
  if (s.pfMenu) setState({ pfMenu: false });
  else if (s.sheet) setState({ sheet: null });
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
export function markHandled(): void {
  const em = getState().chats.find(c => c.flag === "em");
  setState({ handled: true });
  toast(`${em?.name ?? "Emergency"} marked handled`, () => setState({ handled: false }));
}
export function fixBridge(): void {
  setState(s => ({ bridges: s.bridges.map(b => (b.pf === "dc" ? { ...b, up: true } : b)) }));
  toast(`${PF.dc.name} reconnected. 2 late messages arrived`);
}
