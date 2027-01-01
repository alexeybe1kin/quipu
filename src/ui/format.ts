/* Small display helpers for the thread: day labels, durations, file sizes, sender colours, media names. */
import type { MediaKind, Message } from "../core/types";

const DAY = 86_400_000;
const WEEK_DAYS = 7;

/** Local midnight of the day `ts` falls on. */
export const dayStart = (ts: number): number => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "Today", "Yesterday", a weekday within a week, else "4 Nov" (or "4 Nov 2025" in a past year). */
export function dayLabel(day: number, now = Date.now()): string {
  const diff = Math.round((dayStart(now) - day) / DAY);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  const d = new Date(day);
  if (diff < WEEK_DAYS) return d.toLocaleDateString("en-GB", { weekday: "long" });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString("en-GB", sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

/** Milliseconds as "0:07" or "1:02:03". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

/** Bytes as "820 B", "14 KB", "2.4 MB". */
export function humanSize(b?: number): string {
  if (b === undefined) return "";
  if (b < 1024) return `${b} B`;
  const units = ["KB", "MB", "GB"];
  let v = b / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** Sender name colours for group chats: calm tints that read on the dark bubble. */
const NAME_COLORS = ["#ff8e86", "#ffb46b", "#e6c86e", "#6fd6a8", "#7ec8ff", "#8fa8ff", "#c7a4ff", "#f5a3d0"];
export function nameColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return NAME_COLORS[Math.abs(h) % NAME_COLORS.length];
}

export const KIND_LABEL: Record<MediaKind, string> = {
  image: "Photo", video: "Video", voice: "Voice message", audio: "Audio", file: "File", sticker: "Sticker", gif: "GIF",
};
/** "Missed voice call", "Video call", or "Incoming call" when the app does not say more. */
export function callTitle(m: Message): string {
  const k = m.call;
  if (!k) return "";
  const what = k.kind ? `${k.kind} call` : !k.end && !m.me ? "incoming call" : "call";
  const s = k.end === "missed" && !m.me ? `missed ${what}` : what;
  return s[0].toUpperCase() + s.slice(1);
}

/** A call's length as WhatsApp words it: "8 secs", "12 mins", "1 hr 5 mins". */
export function callLength(secs: number): string {
  const n = (v: number, unit: string) => `${v} ${unit}${v === 1 ? "" : "s"}`;
  if (secs < 60) return n(secs, "sec");
  const mins = Math.floor(secs / 60), h = Math.floor(mins / 60);
  return h ? [n(h, "hr"), ...(mins % 60 ? [n(mins % 60, "min")] : [])].join(" ") : n(mins, "min");
}

const KIND_ICON: Partial<Record<MediaKind, string>> = { image: "📷", video: "🎥", voice: "🎤", audio: "🎵", file: "📎" };

/** One line for the chat list: text, or what the media is when there is no text. */
export function previewLine(m: Message): string {
  if (m.deleted) return m.t ? `Deleted: ${m.t}` : "This message was deleted";
  if (m.call) return `${m.call.kind === "video" ? "🎥" : "📞"} ${callTitle(m)}`;
  const md = m.media;
  if (!md) return m.t;
  if (md.kind === "sticker") return m.t || "Sticker";
  const icon = KIND_ICON[md.kind] ?? "";
  const what = md.kind === "file" ? md.name || "File" : md.kind === "audio" ? md.name || "Audio" : KIND_LABEL[md.kind];
  return `${icon} ${m.t || what}`;
}

/** Hostname without "www.", for link cards. */
export function domainOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

/** A schedule label inside a sentence: "today 10:40", "tomorrow 09:00", but "Sat 12 Dec, 10:40" keeps its capitals. */
export const inSentence = (when: string): string => when.replace(/^(Today|Tomorrow|Tonight)\b/, w => w.toLowerCase());

/** Only http(s) links are opened; anything else is shown as text. */
export const safeUrl = (url: string): boolean => /^https?:\/\//i.test(url);
