/* System notifications for new messages: the desktop and Android apps through Tauri's notification plugin,
   the web app through the browser's Notification API. They follow Modes (Everyone / Do not disturb: urgent
   and emergencies / Never disturb: emergencies), skip muted chats and the chat you are looking at, and are
   off until the owner turns them on (the system asks for permission then). They work while Quipu is open
   or in the background. With the web app closed, social-core pushes through the browser's push service
   (public/sw.js shows it); the desktop app keeps running in the tray instead; the Android app keeps a
   connection to the server in a small service (QuipuConnection.kt) that shows the server's notifications. */
import type { Message } from "../core/types";
import { getBackend } from "../core/backend";
import { KIND_LABEL } from "../ui/format";
import { openChat, toast } from "./actions";
import { getState, setState } from "./store";
import type { AppState, ChatView } from "./store";

const KEY = "quipu.notify";
const inTauri = () => "__TAURI_INTERNALS__" in window;
const plugin = () => import("@tauri-apps/plugin-notification");
const onAndroid = () => inTauri() && /Android/.test(navigator.userAgent);

/** Starts or stops the Android connection service (no-op elsewhere). */
async function androidService(on: boolean): Promise<void> {
  if (!onAndroid()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  const env = import.meta.env;
  await invoke("push_service", { on, url: (env.VITE_QUIPU_SERVER as string | undefined) ?? "", token: (env.VITE_QUIPU_TOKEN as string | undefined) ?? "" })
    .catch(() => { /* the app still notifies while open */ });
}

/** Java's String.hashCode, so the app and the Android service use the same notification id per chat. */
function chatNoteId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(31, h) + id.charCodeAt(i)) | 0;
  return h;
}

/** Web Push needs a service worker in a secure context (https or localhost); Tauri's webviews have none. */
const pushable = () => !inTauri() && isSecureContext && "serviceWorker" in navigator && "PushManager" in window;

function b64url(s: string): Uint8Array<ArrayBuffer> {
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(raw, ch => ch.charCodeAt(0));
}

/** Subscribes this browser to pushes from the server. False when it can't (the page keeps notifying). */
async function pushOn(): Promise<boolean> {
  if (!pushable()) return false;
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const b = await getBackend();
    const key = b64url(await b.pushKey());
    let sub = await reg.pushManager.getSubscription();
    const same = sub?.options.applicationServerKey && new Uint8Array(sub.options.applicationServerKey).join() === key.join();
    if (sub && !same) { await sub.unsubscribe(); sub = null; } // the server's key changed
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await b.pushSubscribe(sub.toJSON());
    return true;
  } catch { return false; }
}

async function pushOff(): Promise<void> {
  if (!pushable()) return;
  try {
    const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
    if (!sub) return;
    await (await getBackend()).pushUnsubscribe(sub.endpoint).catch(() => {});
    await sub.unsubscribe();
  } catch { /* nothing to undo */ }
}

/** Whether pushes reach this browser now (then a hidden page leaves notifying to the service worker). */
let pushing = false;

/** At start: renew the push subscription, open a chat a tapped notification asked for. */
export function startNotify(): void {
  const m = /^#chat=(.+)$/.exec(location.hash);
  if (m) { openChat(decodeURIComponent(m[1])); history.replaceState(null, "", location.pathname + location.search); }
  if (onAndroid() && notifyState() === "on") void androidService(true); // keeps the server address current
  if (!pushable()) return;
  navigator.serviceWorker.addEventListener("message", e => {
    const d = e.data as { type?: string; chatId?: string } | null;
    if (d?.type === "open" && d.chatId) openChat(d.chatId);
  });
  if (notifyState() === "on") void pushOn().then(ok => { pushing = ok; });
}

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
  if (notifyState() === "on") { save(false); pushing = false; void pushOff(); void androidService(false); toast("Notifications off"); return; }
  const granted = inTauri()
    ? await plugin().then(async p => (await p.isPermissionGranted()) || (await p.requestPermission()) === "granted").catch(() => false)
    : "Notification" in window && (await Notification.requestPermission()) === "granted";
  if (!granted) { toast("Notifications are blocked. Allow them in your system or browser settings"); setState({}); return; }
  save(true);
  pushing = await pushOn();
  await androidService(true);
  toast(pushing || onAndroid() ? "Notifications on, also with Quipu closed. They follow your Modes" : "Notifications on. They follow your Modes");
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
  // In the background the service worker (web) or the connection service (Android) shows it.
  if ((pushing || onAndroid()) && document.visibilityState !== "visible") return;
  const title = c.group && m.who ? `${m.who} · ${c.name}` : c.name;
  const body = preview(m);
  if (inTauri()) {
    void plugin().then(p => p.sendNotification({ id: chatNoteId(c.id), title, body, group: c.id })).catch(() => { /* not shown */ });
    return;
  }
  try {
    const n = new Notification(title, { body, tag: c.id, icon: c.photo });
    n.onclick = () => { window.focus(); openChat(c.id); n.close(); };
  } catch { /* some phone browsers only notify from a service worker */ }
}
