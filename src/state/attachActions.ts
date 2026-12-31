/* The attach button: sending photos, videos, audio, documents and polls into the open chat. */
import { getBackend } from "../core/backend";
import { toast } from "./actions";
import { reason } from "./groupActions";
import { giveBackReply, takeReply } from "./msgActions";
import { updateChat } from "./store";
import type { ChatView, MsgView } from "./store";

/** The server takes files up to this size. */
export const MAX_FILE = 64 * 1024 * 1024;
export const MAX_AT_ONCE = 10;

export const append = (c: ChatView, m: MsgView): ChatView => ({
  ...c, msgs: [...c.msgs.filter(x => x.id !== m.id).map(x => ({ ...x, fresh: false })), { ...m, fresh: true }], time: m.at,
});

/** A picture's size in pixels, so the chat can reserve its space before it loads. */
async function sideOf(f: File): Promise<{ w?: number; h?: number }> {
  if (!f.type.startsWith("image/")) return {};
  try {
    const b = await createImageBitmap(f);
    const side = { w: b.width, h: b.height };
    b.close();
    return side;
  } catch { return {}; } // a type the browser can't read: send it without a size
}

/** Sends the picked files one after another, in the order picked; the first one carries the reply. Answers with the ones that failed. */
export async function sendFiles(c: ChatView, picked: File[]): Promise<File[]> {
  const files = picked.slice(0, MAX_AT_ONCE);
  if (!files.length) return [];
  if (picked.length > MAX_AT_ONCE) toast(`Sending the first ${MAX_AT_ONCE} files`);
  const tooBig = files.filter(f => f.size > MAX_FILE);
  const ok = files.filter(f => f.size <= MAX_FILE && f.size > 0);
  if (!ok.length) { toast(tooBig.length ? "A file must be under 64 MB" : "That file is empty"); return []; }
  toast(ok.length === 1 ? `Sending ${ok[0].name}…` : `Sending ${ok.length} files…`);
  let replyTo = takeReply(c.id);
  const b = await getBackend();
  const failed: File[] = [];
  let sent = 0, why = "";
  for (const f of ok) {
    try {
      const m = await b.sendFile(c.id, f, { name: f.name, pf: c.cur || c.pf, ...(await sideOf(f)), replyTo });
      replyTo = undefined;
      updateChat(c.id, x => append(x, m));
      sent++;
    } catch (e) { why = reason(e, "Couldn't send the file. Try again"); failed.push(f); }
  }
  giveBackReply(c.id, replyTo);
  if (sent === ok.length && !tooBig.length) toast(sent === 1 ? "Sent" : `${sent} files sent`);
  else if (tooBig.length && sent === ok.length) toast(`${sent} sent. ${tooBig.length} over 64 MB skipped`);
  else toast(sent ? `${sent} of ${ok.length} sent. ${why}` : why);
  return failed;
}

/** Sends a new poll; true when it went out (the form closes), false after saying why not. */
export async function sendPoll(c: ChatView, q: string, opts: string[], multi: boolean): Promise<boolean> {
  try {
    const m = await (await getBackend()).sendPoll(c.id, q.trim(), opts, multi, c.cur || c.pf);
    updateChat(c.id, x => append(x, m));
    toast("Poll sent");
    return true;
  } catch (e) {
    toast(reason(e, "Couldn't send the poll. Try again"));
    return false;
  }
}
