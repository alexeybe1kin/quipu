/* A chip above the message field: puts what you typed into the language the other person writes in (worked out
   from their messages). It only replaces the text in the field; nothing is sent, and one tap brings your text back. */
import { useEffect, useState } from "react";
import { setDraft } from "../state/chatActions";
import { chatLang, detect, langName, reads, translateDraft, useLang } from "../state/lang";
import { getState } from "../state/store";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";

const MIN_CHARS = 2;

export function DraftTranslate({ c, draft }: { c: ChatView; draft: string }) {
  const p = useLang();
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ mine: string; theirs: string } | null>(null); // the draft before and after
  useEffect(() => { setLast(null); setBusy(false); }, [c.id]);

  if (last && draft === last.theirs) {
    return <button className="savedchip glass" onClick={() => { setDraft(last.mine); setLast(null); }}><Icon n="globe" c="s16" />Back to my text</button>;
  }
  const their = p.mine ? chatLang(c) : null;
  const text = draft.trim();
  if (!their || reads(their, p) || text.length < MIN_CHARS || detect(text) === their) return null;

  async function go(to: string) {
    setBusy(true);
    const theirs = await translateDraft(text, to);
    setBusy(false);
    if (theirs === null || getState().draft !== draft) return; // failed, or the text changed meanwhile
    setLast({ mine: draft, theirs });
    setDraft(theirs);
  }
  return (
    <button className="savedchip glass" disabled={busy} aria-busy={busy} onClick={() => void go(their)}>
      <Icon n="globe" c="s16" />{busy ? "Translating…" : `Translate to ${langName(their)}`}
    </button>
  );
}
