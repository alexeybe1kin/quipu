/* System notifications for new messages: the desktop and Android apps through Tauri's notification plugin,
   the web app through the browser's Notification API. They follow Modes (Everyone / Do not disturb: urgent
   and emergencies / Never disturb: emergencies), skip muted chats and the chat you are looking at, and are
   off until the owner turns them on (the system asks for permission then). They work while Quipu is open
   or in the background; with the app closed there is no push yet. */
import type { Message } from "../core/types";
import { KIND_LABEL } from "../ui/format";
import { openChat, toast } from "./actions";
import { getState, setState } from "./store";
import type { AppState, ChatView } from "./store";

const KEY = "quipu.notify";
const inTauri = () => "__TAURI_INTERNALS__" in window;
const plugin = () => import("@tauri-apps/plugin-notification");

export type NotifyState = "on" | "off" | "blocked" | "unsupported";

export function notifyState(): NotifyState {
  if (!inTauri()) {
    if (!("Notification" in window)) return "unsupported";
    if (Notification.permission === "denied") return "blocked";
  }
  try { return localStorage.getItem(KEY) === "on" ? "on" : "off"; } catch { return "off"; }
}

function save(on: boolean): void {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private mode: not remembered */ }
  setState({}); // redraw Settings
}

/** Turns notifications on (asking the system first) or off. */
export async function toggleNotify(): Promise<void> {
  if (notifyState() === "on") { save(false); toast("Notifications off"); return; }
  const granted = inTauri()
    ? await plugin().then(async p => (await p.isPermissionGranted()) || (await p.requestPermission()) === "granted").catch(() => false)
    : "Notification" in window && (await Notification.requestPermission()) === "granted";
  if (!granted) { toast("Notifications are blocked. Allow them in your system or browser settings"); setState({}); return; }
  save(true);
  toast("Notifications on. They follow your Modes");
}

/** Whether this message should make a notification: it follows Modes, mutes and what is on screen. */
export function shouldNotify(c: ChatView, m: Message, s: AppState): boolean {
  if (m.me || m.sched || m.notice || c.muted) return false;
  const watching = s.open === c.id && document.visibilityState === "visible" && document.hasFocus();
  if (watching) return false;
  const em = c.flag === "em" && !s.handled;
  if (s.modes.reach === "never") return em;
  if (s.modes.reach === "dnd") return em || c.flag === "urg";
  return true;
}

function preview(m: Message): string {
  const t = m.t || (m.poll ? `Poll: ${m.poll.q}` : m.media ? KIND_LABEL[m.media.kind] : "New message");
  return t.length > 140 ? `${t.slice(0, 139)}…` : t;
}

/** Shows one notification for a new message, if the owner wants it. */
export function notifyMessage(c: ChatView, m: Message): void {
  if (notifyState() !== "on" || !shouldNotify(c, m, getState())) return;
  const title = c.group && m.who ? `${m.who} · ${c.name}` : c.name;
  const body = preview(m);
  if (inTauri()) {
    void plugin().then(p => p.sendNotification({ title, body, group: c.id })).catch(() => { /* not shown */ });
    return;
  }
  try {
    const n = new Notification(title, { body, tag: c.id, icon: c.photo });
    n.onclick = () => { window.focus(); openChat(c.id); n.close(); };
  } catch { /* some phone browsers only notify from a service worker */ }
}
