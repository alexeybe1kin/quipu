/* Per-message actions: reply, reactions, the message menu, the photo viewer, jump to a quoted message, live upserts. */
import { withVote } from "../core/poll";
import type { Media, Message, Reaction } from "../core/types";
import { getBackend } from "../core/backend";
import { call, toast } from "./actions";
import { reason } from "./groupActions";
import { chatById } from "./selectors";
import { getState, setState, updateChat } from "./store";
import type { ChatView, MsgView } from "./store";

const HIGHLIGHT_MS = 1400;
export const QUICK_REACTS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

const focusMsg = () => window.setTimeout(() => document.getElementById("msg")?.focus(), 0);
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Add the owner's `key`, or take it away when it is already theirs. Returns a new list. */
export function toggleReaction(list: Reaction[] | undefined, key: string): Reaction[] {
  const cur = list ?? [];
  const hit = cur.find(r => r.k === key);
  if (!hit) return [...cur, { k: key, n: 1, me: true }];
  if (hit.me) return cur.flatMap(r => (r.k !== key ? [r] : r.n > 1 ? [{ ...r, n: r.n - 1, me: false }] : []));
  return cur.map(r => (r.k === key ? { ...r, n: r.n + 1, me: true } : r));
}

/** A live message: a known id replaces that message where it is (edit, reaction, delete, late media). */
export function upsertMessage(c: ChatView, m: Message, open: boolean): ChatView {
  if (c.msgs.some(x => x.id === m.id)) return { ...c, msgs: c.msgs.map(x => (x.id === m.id ? { ...m } : x)) };
  return { ...c, msgs: [...c.msgs, m], time: m.sched ? c.time : m.at,
    unread: open || m.me ? c.unread : c.unread + 1,
    typing: m.me ? c.typing : false }; // their message arrived, so they stopped typing
}

/* ---------- Reply ---------- */
export function startReply(msgId: string): void {
  setState({ replyTo: msgId, msgMenu: null });
  focusMsg();
}
export const cancelReply = () => setState({ replyTo: null });
/** The message being answered in this chat, for a sticker, GIF or file that goes out now; the reply bar closes. */
export function takeReply(chatId: string): string | undefined {
  const s = getState();
  if (s.open !== chatId || !s.replyTo) return undefined;
  setState({ replyTo: null });
  return s.replyTo;
}
/** Sending failed: the reply bar comes back, unless the owner has moved on. */
export function giveBackReply(chatId: string, id?: string): void {
  const s = getState();
  if (id && s.open === chatId && !s.replyTo) setState({ replyTo: id });
}

/** The message the composer is answering, if it is still in the open chat. */
export function replyTarget(): MsgView | undefined {
  const s = getState();
  return s.replyTo ? chatById(s, s.open)?.msgs.find(m => m.id === s.replyTo) : undefined;
}

/* ---------- Polls ---------- */
/** Tap an option: one-answer polls switch to it (tap again to take the vote back); others toggle it. */
export function vote(chatId: string, m: Message, optId: string): void {
  if (!m.poll) return;
  const mine = m.poll.opts.filter(o => o.me).map(o => o.id);
  const answers = m.poll.multi
    ? (mine.includes(optId) ? mine.filter(x => x !== optId) : [...mine, optId])
    : (mine.includes(optId) ? [] : [optId]);
  updateChat(chatId, c => ({ ...c, msgs: c.msgs.map(x => (x.id === m.id && x.poll ? { ...x, poll: withVote(x.poll, answers) } : x)) }));
  call(b => b.vote(chatId, m.id, answers));
}

/* ---------- Reactions ---------- */
export function react(chatId: string, msgId: string, key: string): void {
  updateChat(chatId, c => ({ ...c, msgs: c.msgs.map(m => (m.id === msgId ? { ...m, reacts: toggleReaction(m.reacts, key) } : m)) }));
  setState({ msgMenu: null });
  call(b => b.react(chatId, msgId, key));
}

/* ---------- Menu and viewer ---------- */
export const openMsgMenu = (chatId: string, msgId: string, x: number, y: number) => setState({ msgMenu: { chatId, msgId, x, y } });
export const closeMsgMenu = () => setState({ msgMenu: null });
/** Opens Message info for one message (from its menu). */
export const openInfo = (chatId: string, msgId: string) => setState({ msgMenu: null, sheet: { k: "info", id: chatId, msg: msgId } });
/** `from` names the message, so the viewer can show its sender, its actions and the chat's other media. */
export const openViewer = (m: Media, from?: { chatId: string; msgId: string }) => setState({ viewer: { m, ...from }, msgMenu: null });
export const closeViewer = () => setState({ viewer: null });

/* ---------- Forward ---------- */
/** Opens the chat picker for forwarding one message. */
export const openForward = (chatId: string, msgId: string) => setState({ msgMenu: null, sheet: { k: "fwd", id: chatId, msg: msgId } });

/** Sends a copy of `msgId` into each picked chat, one after another; says how it went. */
export async function forwardTo(msgId: string, targets: string[]): Promise<void> {
  setState({ sheet: null });
  const b = await getBackend();
  let sent = 0, why = "";
  for (const id of targets) {
    const c = chatById(getState(), id);
    try {
      const m = await b.forward(id, msgId, c?.cur);
      updateChat(id, x => upsertMessage(x, m, true));
      sent++;
    } catch (e) { why = reason(e, "Couldn't forward. Try again") }
  }
  const one = targets.length === 1 ? chatById(getState(), targets[0])?.name : undefined;
  if (sent === targets.length) toast(one ? `Forwarded to ${one}` : `Forwarded to ${sent} chats`);
  else toast(sent ? `Forwarded to ${sent} of ${targets.length}. ${why}` : why);
}

export function copyText(t: string): void {
  setState({ msgMenu: null });
  navigator.clipboard?.writeText(t).then(() => toast("Copied"), () => toast("Couldn't copy"));
}

/** Scroll to a quoted message and flash it; says so when it is not loaded. */
export function jumpTo(msgId: string): void {
  const el = document.getElementById(`m-${msgId}`);
  if (!el) { toast("That message isn't loaded"); return; }
  el.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  el.classList.remove("hl");
  void el.offsetWidth; // restart the flash when tapped twice
  el.classList.add("hl");
  window.setTimeout(() => el.classList.remove("hl"), HIGHLIGHT_MS);
}
