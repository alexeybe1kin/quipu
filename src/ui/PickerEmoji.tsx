/* The Emoji tab of the picker: every emoji by category (the tab bar jumps to one and follows the scroll), or the
   ones matching a search. A tap puts the emoji into the message at the cursor; the picker stays open for more. */
import { useEffect, useMemo, useRef, useState } from "react";
import { setDraft } from "../state/chatActions";
import { cx } from "../state/selectors";
import { getState } from "../state/store";
import { Emo } from "./Emoji";
import type { SearchProps } from "./PickerSearch";

/** [category, [[emoji, "words to search by"], …]] from scripts/build-emoji.mjs. */
type List = [string, [string, string][]][];
/** The picture on each category's tab, in the list's order. */
const TAB_ICONS = ["😀", "🐻", "🍔", "⚽", "🚗", "💡", "🔣", "🏁"];
const MAX_FOUND = 120;

/** Takes away what stands before the cursor, a whole emoji at a time (the keyboard is away while the panel is open). */
export function eraseBack() {
  const draft = getState().draft;
  const field = document.getElementById("msg") as HTMLTextAreaElement | null;
  const from = Math.min(field?.selectionStart ?? draft.length, draft.length), to = Math.min(field?.selectionEnd ?? draft.length, draft.length);
  const last = from === to ? [...new Intl.Segmenter().segment(draft.slice(0, from))].pop() : undefined;
  const at = last ? last.index : from;
  if (at === to) return;
  setDraft(draft.slice(0, at) + draft.slice(to));
  window.setTimeout(() => field?.setSelectionRange(at, at), 0);
}

/** Puts the emoji where the cursor is in the message field (at the end when the field was never touched). */
function insert(emoji: string) {
  const draft = getState().draft;
  const field = document.getElementById("msg") as HTMLTextAreaElement | null;
  const at = Math.min(field?.selectionStart ?? draft.length, draft.length);
  setDraft(draft.slice(0, at) + emoji + draft.slice(at));
  window.setTimeout(() => field?.setSelectionRange(at + emoji.length, at + emoji.length), 0);
}

export function PickerEmoji({ q, setQ, field }: SearchProps) {
  const [list, setList] = useState<List | null>(null);
  const [cat, setCat] = useState(0);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void import("./emojiList.json").then(m => { if (live) setList(m.default as List); });
    return () => { live = false; };
  }, []);

  const typed = q.trim().toLowerCase();
  const found = useMemo(() => {
    if (!list || !typed) return null;
    const words = typed.split(/\s+/);
    return list.flatMap(([, items]) => items).filter(([, w]) => words.every(x => w.includes(x))).slice(0, MAX_FOUND);
  }, [list, typed]);

  const jump = (i: number) => {
    setQ("");
    setCat(i);
    window.setTimeout(() => body.current?.querySelector(`[data-cat="${i}"]`)?.scrollIntoView({ block: "start" }), 0);
  };
  const onScroll = () => {
    const box = body.current;
    if (!box || found) return;
    const top = box.getBoundingClientRect().top + 24;
    const heads = [...box.querySelectorAll<HTMLElement>("[data-cat]")];
    const at = heads.filter(h => h.getBoundingClientRect().top <= top).length - 1;
    setCat(Math.max(0, at));
  };

  return (
    <>
      <div className="pk-cats" data-own-scroll role="tablist" aria-label="Emoji categories">
        {(list ?? []).map(([name], i) => (
          <button key={name} role="tab" aria-selected={!found && cat === i} aria-label={name} title={name} className={cx(!found && cat === i && "on")}
            onClick={() => jump(i)}><Emo t={TAB_ICONS[i] ?? "🙂"} /></button>
        ))}
      </div>
      {field}
      <div className="pk-body" ref={body} data-own-scroll onScroll={onScroll}>
        {!list ? <p className="hint gif-note">Loading…</p>
          : found ? (found.length
            ? <div className="pk-emo">{found.map(([e, w]) => <button key={e} title={w} aria-label={w} onClick={() => insert(e)}><Emo t={e} /></button>)}</div>
            : <p className="hint gif-note">No emoji found for “{q.trim()}”.</p>)
          : list.map(([name, items], i) => (
            <section key={name} data-cat={i} className="pk-sec">
              <h5>{name}</h5>
              <div className="pk-emo">{items.map(([e, w]) => <button key={e} title={w} aria-label={w} onClick={() => insert(e)}><Emo t={e} /></button>)}</div>
            </section>
          ))}
      </div>
    </>
  );
}
