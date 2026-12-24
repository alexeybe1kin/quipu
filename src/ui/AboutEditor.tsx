/* What a chat is about (in the person sheet): a short text the AI reads as context for questions. The AI writes it and keeps
   it fresh; once the owner edits it, it stays as they wrote it. Emptying it hands it back to the AI. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { Backend } from "../core/backend";
import type { ChatAbout } from "../core/types";
import { reason } from "../state/groupActions";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";

const MAX_ABOUT = 1000;
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function note(a: ChatAbout, aiOff: boolean): string {
  if (aiOff) return "AI is off for this chat, so it never sees this.";
  if (a.mine) return `You wrote this on ${day.format(a.at)}. AI uses it and won't change it. Empty it to let AI write it again.`;
  if (a.text) return `Written by AI on ${day.format(a.at)}. Fix anything that's wrong: your version stays.`;
  return "AI writes this by itself after a few messages, or you can. It helps AI understand your questions.";
}

export function AboutEditor({ c }: { c: ChatView }) {
  const [about, setAbout] = useState<ChatAbout | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"load" | "save" | "ai" | null>("load");
  const [err, setErr] = useState("");

  /** Runs a call and shows the description as the server now has it. */
  async function run(kind: "load" | "save" | "ai", fn: (b: Backend) => Promise<ChatAbout>, failed: string, live = () => true) {
    setBusy(kind); setErr("");
    try {
      const a = await fn(await getBackend());
      if (live()) { setAbout(a); setText(a.text); }
    } catch (e) { if (live()) setErr(kind === "load" ? failed : reason(e, failed)); }
    if (live()) setBusy(null);
  }
  useEffect(() => {
    let live = true;
    void run("load", b => b.chatAbout(c.id), "Couldn't load the description. Your server may need an update", () => live);
    return () => { live = false; };
  }, [c.id]);

  const changed = !!about && text.trim() !== about.text;
  return (
    <div className="tags cabout">
      <textarea dir="auto" value={text} maxLength={MAX_ABOUT} disabled={!about || busy === "ai"} onChange={e => setText(e.target.value)}
        aria-label={`About ${c.name}`} placeholder={busy === "load" ? "Loading…" : c.group ? "Parents of class 11B. Dana organises the trips…" : "My cousin. We mostly talk about football…"} />
      {about ? (
        <div className="tags-more">
          {changed ? <><button className="on" disabled={!!busy} onClick={() => void run("save", b => b.setChatAbout(c.id, text.trim()), "Couldn't save. Try again")}>
            <Icon n="check" c="s14" />{busy === "save" ? "Saving…" : "Save"}</button>
            <button disabled={!!busy} onClick={() => setText(about.text)}><Icon n="close" c="s14" />Undo changes</button></>
            : c.aiOff ? null : <button disabled={!!busy} onClick={() => void run("ai", b => b.writeChatAbout(c.id), "AI couldn't write it. Try again")}>
              <Icon n="wand" c="s14" />{busy === "ai" ? "Reading the chat…" : about.mine ? "Replace with AI's version" : about.text ? "Write it again" : "Write it now"}</button>}
        </div>
      ) : null}
      {err ? <p className="tags-note ask-err" role="alert">{err}</p> : about ? <p className="tags-note">{note(about, !!c.aiOff)}</p> : null}
    </div>
  );
}
