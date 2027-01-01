/* Per-chat actions: send, suggestions, schedule, read/mute/pin, person settings, block and hide, swipes. */
import type { Platform, TypingAsk } from "../core/types";
import { PF } from "../ui/Icons";
import { inSentence } from "../ui/format";
import { getBackend } from "../core/backend";
import { call, handleEmergency, openChat, toast } from "./actions";
import { reason } from "./groupActions";
import { chatById, held, isEm, noReceipts } from "./selectors";
import { getState, setState, updateChat } from "./store";
import { durLabel } from "./typing";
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
  if (!s.draft.trim()) { toast("Type a message, or tap the microphone and talk"); return; }
  const text = s.draft.trim(), pf = c.cur || c.pf, replyTo = s.replyTo ?? undefined;
  updateChat(c.id, x => ({ ...x, flag: x.flag === "em" ? x.flag : undefined, suggest: undefined, typing: false, peeked: false }));
  setState({ draft: "", peek: null, replyTo: null });
  call(b => b.send(c.id, text, pf, replyTo).then(m => updateChat(c.id, x => appendFresh(x, m))));
  if (isEm(c, s)) handleEmergency(c.id, `Sent. ${c.name}'s emergency marked handled`);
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
/** `at` is what the server reads (an RFC 3339 time or a label like "Tomorrow 09:00"); `label` is what the owner sees. */
export function schedule(id: string, at: string, label = at, typing?: TypingAsk, delay?: [number, number]): void {
  const text = getState().draft;
  if (!text) { toast("Type a message first"); return; }
  setState({ draft: "", sheet: null });
  call(b => b.schedule(id, text, at, typing, delay).then(m => updateChat(id, x => appendFresh(x, m))));
  toast(`Scheduled for ${inSentence(label)}${typing ? `, typing ${durLabel(typing.secs)} first` : ""}`);
}
/** Takes the chat's scheduled message off the server's queue, then off the screen. Null when it could not (said in a toast). */
async function dropScheduled(id: string): Promise<MsgView | null> {
  const m = chatById(getState(), id)?.msgs.find(x => x.sched);
  setState({ sheet: null });
  if (!m) return null;
  try {
    await (await getBackend()).unschedule(id, m.id);
  } catch (e) {
    toast(reason(e, "Couldn't change the scheduled message. Try again"));
    return null;
  }
  updateChat(id, x => ({ ...x, msgs: x.msgs.filter(y => y.id !== m.id) }));
  return m;
}
export async function schedEdit(id: string): Promise<void> {
  const m = await dropScheduled(id);
  if (m) { setState({ draft: m.t }); focusMsg(); }
}
export async function schedNow(id: string): Promise<void> {
  const m = await dropScheduled(id), c = chatById(getState(), id);
  if (m && c) call(b => b.send(id, m.t, c.cur || c.pf).then(x => updateChat(id, y => appendFresh(y, x))));
}
export async function schedCancel(id: string): Promise<void> {
  if (await dropScheduled(id)) toast("Scheduled message cancelled");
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
/** Flips a per-chat switch here and saves it on the server (so it survives a reload and the server's AI checks see it). */
function flipFlag(id: string, k: "aiOff" | "dndPass" | "noReceipts"): void {
  const c = chatById(getState(), id);
  if (!c) return;
  const on = k === "noReceipts" ? !noReceipts(c) : !c[k];
  updateChat(id, x => ({ ...x, [k]: on, ...(k === "noReceipts" ? { receipts: undefined } : {}) }));
  call(b => b.setChatFlags(id, { [k]: on }));
}
export const toggleReceipts = (id: string) => flipFlag(id, "noReceipts");
export const toggleDndPass = (id: string) => flipFlag(id, "dndPass");
export const toggleAi = (id: string) => flipFlag(id, "aiOff");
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
  if (v !== "hide") { void blockOnApps(id, v); return; }
  const r = removeChat(id);
  if (!r) return;
  setState({ open: null });
  call(b => b.block(id, { kind: "hide" }));
  toast(`${r.c.name} hidden forever. Only you know`, r.restore);
}

/** A real block goes to WhatsApp or Instagram, which must confirm it, so this waits before it says "blocked". */
async function blockOnApps(id: string, v: Platform | "all"): Promise<void> {
  const name = chatById(getState(), id)?.name ?? "They";
  const where = v === "all" ? "every app" : PF[v].name;
  setState({ sheet: null });
  toast(`Blocking ${name} on ${where}…`);
  const pf = v === "all" ? undefined : v;
  try {
    await (await getBackend()).block(id, pf ? { kind: "platform", pf } : { kind: "everywhere" });
  } catch (e) { toast(reason(e, "Couldn't block. Try again, or block them in the app")); return; }
  const r = removeChat(id);
  setState({ open: null });
  toast(`${name} blocked on ${where}`, () => { r?.restore(); void unblockOnApps(id, name, pf); });
}

async function unblockOnApps(id: string, name: string, pf?: Platform): Promise<void> {
  try {
    await (await getBackend()).unblock(id, pf);
    toast(`${name} unblocked`);
  } catch (e) { toast(reason(e, "Couldn't unblock. Unblock them in the app")); }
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
