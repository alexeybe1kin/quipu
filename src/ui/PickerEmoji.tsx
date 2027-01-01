/* The Emoji tab of the picker: every emoji by category (the tab bar jumps to one and follows the scroll), or the
   ones matching a search. A tap puts the emoji into the message at the cursor; the picker stays open for more. */
import { useEffect, useMemo, useRef, useState } from "react";
import { setDraft } from "../state/chatActions";
import { cx } from "../state/selectors";
import { getState } from "../state/store";
import { Emo } from "./Emoji";
import { Icon } from "./Icons";

/** [category, [[emoji, "words to search by"], …]] from scripts/build-emoji.mjs. */
type List = [string, [string, string][]][];
/** The picture on each category's tab, in the list's order. */
const TAB_ICONS = ["😀", "🐻", "🍔", "⚽", "🚗", "💡", "🔣", "🏁"];
const MAX_QUERY = 30;
const MAX_FOUND = 120;

/** Puts the emoji where the cursor is in the message field (at the end when the field was never touched). */
function insert(emoji: string) {
  const draft = getState().draft;
  const field = document.getElementById("msg") as HTMLTextAreaElement | null;
  const at = Math.min(field?.selectionStart ?? draft.length, draft.length);
  setDraft(draft.slice(0, at) + emoji + draft.slice(at));
  window.setTimeout(() => field?.setSelectionRange(at + emoji.length, at + emoji.length), 0);
}

export function PickerEmoji() {
  const [list, setList] = useState<List | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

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
      <div className="pk-cats" role="tablist" aria-label="Emoji categories">
        {(list ?? []).map(([name], i) => (
          <button key={name} role="tab" aria-selected={!found && cat === i} aria-label={name} title={name} className={cx(!found && cat === i && "on")}
            onClick={() => jump(i)}><Emo t={TAB_ICONS[i] ?? "🙂"} /></button>
        ))}
      </div>
      <label className="pk-q"><Icon n="search" c="s20" />
        <input ref={input} value={q} maxLength={MAX_QUERY} onChange={e => setQ(e.target.value)} placeholder="Search emoji" aria-label="Search emoji" />
        {q ? <button className="ib" onClick={() => { setQ(""); input.current?.focus(); }} aria-label="Clear search"><Icon n="close" c="s18" /></button> : null}
      </label>
      <div className="pk-body" ref={body} onScroll={onScroll}>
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
