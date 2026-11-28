/* Per-chat actions: send, suggestions, schedule, read/mute/pin, person settings, block and hide, swipes. */
import type { Platform } from "../core/types";
import { PF } from "../ui/Icons";
import { call, openChat, toast } from "./actions";
import { chatById, held, isEm } from "./selectors";
import { getState, setState, updateChat } from "./store";
import type { ChatView, MsgView } from "./store";

const focusMsg = () => window.setTimeout(() => document.getElementById("msg")?.focus(), 0);
const openOne = () => chatById(getState(), getState().open);
const appendFresh = (c: ChatView, m: MsgView): ChatView => ({
  ...c, msgs: [...c.msgs.filter(x => x.id !== m.id).map(x => ({ ...x, fresh: false })), { ...m, fresh: true }],
  time: m.sched ? c.time : m.at,
});

/* ---------- Composer ---------- */
export const setDraft = (t: string) => setState({ draft: t });
export function applySuggestion(t: string): void { setState({ draft: t }); focusMsg(); }

/** Tab in the field: empty or showing a suggestion -> the next suggestion. Returns true when it handled the key. */
export function cycleSuggestion(): boolean {
  const s = getState(), c = openOne();
  if (!c?.suggest || c.sugOff) return false;
  const i = c.suggest.indexOf(s.draft);
  if (s.draft && i < 0) return false;
  setState({ draft: c.suggest[(i + 1) % c.suggest.length] });
  return true;
}

export function send(): void {
  const s = getState(), c = openOne();
  if (!c) return;
  if (!s.draft) { toast("Hold to record a voice message"); return; }
  const text = s.draft, pf = c.cur || c.pf, replyTo = s.replyTo ?? undefined;
  updateChat(c.id, x => ({ ...x, flag: x.flag === "em" ? x.flag : undefined, suggest: undefined, typing: false, peeked: false }));
  setState({ draft: "", peek: null, replyTo: null });
  call(b => b.send(c.id, text, pf, replyTo).then(m => updateChat(c.id, x => appendFresh(x, m))));
  if (isEm(c, s)) {
    setState({ handled: true });
    toast(`Sent. ${c.name}'s emergency marked handled`, () => setState({ handled: false }));
  }
}

export function sayHi(id: string): void { openChat(id); setState({ draft: "hey! how have you been?" }); }

export function streakNow(): void {
  const c = openOne();
  if (!c) return;
  const n = (c.streak || 0) + 1;
  updateChat(c.id, x => ({ ...x, streak: n }));
  call(b => b.send(c.id, "🙂", c.cur || c.pf).then(m => updateChat(c.id, x => appendFresh(x, m))));
  toast(`Streak kept: ${n} days`);
}

export function pickPf(id: string, pf: Platform): void {
  const c = chatById(getState(), id);
  setState({ pfMenu: false });
  if (!c || (c.cur || c.pf) === pf) return;
  updateChat(id, x => ({ ...x, cur: pf }));
  toast(`Replies now go to ${PF[pf].name}`);
}

/* ---------- Scheduled messages ---------- */
export function schedule(id: string, at: string): void {
  const text = getState().draft;
  if (!text) { toast("Type a message first"); return; }
  setState({ draft: "", sheet: null });
  call(b => b.schedule(id, text, at).then(m => updateChat(id, x => appendFresh(x, m))));
  toast(`Scheduled for ${at.toLowerCase()}`);
}
export function schedEdit(id: string): void {
  const m = chatById(getState(), id)?.msgs.find(x => x.sched);
  if (!m) return;
  updateChat(id, x => ({ ...x, msgs: x.msgs.filter(y => y !== m) }));
  setState({ draft: m.t, sheet: null });
}
export function schedNow(id: string): void {
  updateChat(id, x => ({ ...x, msgs: x.msgs.map(m => (m.sched ? { ...m, sched: false, at: "19:12", read: false } : m)) }));
  setState({ sheet: null });
}
export function schedCancel(id: string): void {
  updateChat(id, x => ({ ...x, msgs: x.msgs.filter(m => !m.sched) }));
  setState({ sheet: null });
  toast("Scheduled message cancelled");
}

/* ---------- Read, mute, pin, person ---------- */
export function markRead(id: string): void {
  const s = getState(), c = chatById(s, id);
  if (!c) return;
  updateChat(id, x => ({ ...x, unread: x.unread ? 0 : 1 }));
  setState({ sheet: null });
  if (c.unread) call(b => b.markRead(id, !held(c, s)));
}
export function mute(id: string, quiet = false): void {
  const c = chatById(getState(), id);
  if (!c) return;
  const muted = !c.muted;
  updateChat(id, x => ({ ...x, muted }));
  call(b => b.setMuted(id, muted));
  if (!quiet) toast(muted ? `${c.name} muted` : `${c.name} unmuted`);
}
/** Moves a chat to the Archived list or back. On WhatsApp it stays as it is: bridges can't archive there. */
export function archive(id: string): void {
  const c = chatById(getState(), id);
  if (!c) return;
  const archived = !c.archived;
  updateChat(id, x => ({ ...x, archived }));
  setState({ sheet: null });
  call(b => b.setArchived(id, archived));
  toast(archived ? `${c.name} archived` : `${c.name} unarchived`);
}
export function pin(id: string): void { updateChat(id, x => ({ ...x, pinned: !x.pinned })); setState({ sheet: null }); }
export function setPrio(id: string, prio: number): void { updateChat(id, x => ({ ...x, prio })); call(b => b.setPriority(id, prio)); }
export const setLabel = (id: string, label: string) => updateChat(id, x => ({ ...x, label }));
export const toggleReceipts = (id: string) => updateChat(id, x => ({ ...x, receipts: x.receipts === "hold" ? undefined : "hold" }));
export const toggleDndPass = (id: string) => updateChat(id, x => ({ ...x, dndPass: !x.dndPass }));
export const toggleAi = (id: string) => updateChat(id, x => ({ ...x, aiOff: !x.aiOff }));
export const toggleSug = (id: string) => updateChat(id, x => ({ ...x, sugOff: !x.sugOff }));

/* ---------- Hide and block (Undo puts the chat back where it was) ---------- */
function removeChat(id: string): { c: ChatView; restore: () => void } | null {
  const s = getState(), i = s.chats.findIndex(c => c.id === id);
  if (i < 0) return null;
  const c = s.chats[i];
  setState(x => ({ chats: x.chats.filter(y => y.id !== id), sheet: null, open: x.open === id ? null : x.open }));
  return { c, restore: () => setState(x => ({ chats: [...x.chats.slice(0, i), c, ...x.chats.slice(i)] })) };
}
export function hidePerson(id: string): void {
  const r = removeChat(id);
  if (r) toast(`${r.c.name} hidden from Inbox`, r.restore);
}
export function blockGo(id: string, v: Platform | "hide" | "all"): void {
  const r = removeChat(id);
  if (!r) return;
  setState({ open: null });
  call(b => b.block(id, v === "hide" ? { kind: "hide" } : v === "all" ? { kind: "everywhere" } : { kind: "platform", pf: v }));
  const name = r.c.name;
  toast(v === "hide" ? `${name} hidden forever. Only you know` : v === "all" ? `${name} blocked on every app` : `${name} blocked on ${PF[v].name}`, r.restore);
}

/* ---------- System cards in a chat ---------- */
export function pushy(v: "reply" | "mute"): void {
  if (v === "reply") { document.getElementById("msg")?.focus(); return; }
  updateChat("alex", x => ({ ...x, muted: true, flag: undefined }));
  call(b => b.setMuted("alex", true));
  toast("Alex muted for 1 day");
}
export function ghost(v: "later" | "stop"): void {
  updateChat("tomas", x => ({ ...x, flag: undefined }));
  toast(v === "later" ? "I'll remind you at 20:00" : "No more reminders about Tomás");
}

/* ---------- Swipes: right = read/unread, left = mute/unmute. Always says what happened, with Undo. ---------- */
export function swipeDone(id: string, right: boolean): void {
  const c = chatById(getState(), id);
  if (!c) return;
  if (right) {
    const was = c.unread;
    markRead(id);
    toast(was ? `${c.name} marked read` : `${c.name} marked unread`, () => updateChat(id, x => ({ ...x, unread: was })));
  } else {
    mute(id, true);
    toast(!c.muted ? `${c.name} muted` : `${c.name} unmuted`, () => mute(id, true));
  }
}
