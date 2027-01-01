/* Hashtags on one chat (in the person sheet): each opens everyone who has it and has a remove button, a field to add
   more (Enter, a comma or the next # adds it), and ones used on other chats to add with one tap. */
import { useState } from "react";
import type { KeyboardEvent } from "react";
import { MAX_TAGS, MAX_TAG_CHARS, findTag, otherTags, setTags, splitTags } from "../state/tagActions";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";

const SUGGEST = 8;

export function TagEditor({ c }: { c: ChatView }) {
  const tags = useStore().chatTags[c.id] ?? [];
  const [text, setText] = useState("");
  const full = tags.length >= MAX_TAGS;

  function add(raw: string) {
    setText("");
    const next = splitTags(raw).filter(t => !tags.includes(t)).slice(0, MAX_TAGS - tags.length);
    if (next.length && !full) setTags(c.id, [...tags, ...next]);
  }
  /** Phone keyboards send no key names, so a comma or the "#" of the next tag is read from the text itself. */
  function onType(v: string) {
    const next = Math.max(v.lastIndexOf(","), v.lastIndexOf("#"));
    if (next > 0 && splitTags(v.slice(0, next)).length) { add(v.slice(0, next)); setText(v.slice(next).replace(/^,/, "")); }
    else setText(v);
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(text); }
    else if (e.key === "Backspace" && !text && tags.length) setTags(c.id, tags.slice(0, -1));
  }
  const more = otherTags(c.id, SUGGEST);
  return (
    <div className="tags">
      <div className="tags-box">
        {tags.map(t => (
          <span key={t} className="tag"><button className="tag-t" onClick={() => findTag(t)} aria-label={`Show everyone with #${t}`}>#{t}</button>
            <button aria-label={`Remove #${t}`} onClick={() => setTags(c.id, tags.filter(x => x !== t))}><Icon n="close" c="s14" /></button></span>
        ))}
        {full ? null : <input value={text} maxLength={(MAX_TAG_CHARS + 2) * MAX_TAGS} placeholder={tags.length ? "Add #" : "#gym #school #family"}
          aria-label={`Add hashtags to ${c.name}`} enterKeyHint="done" autoCapitalize="none"
          onChange={e => onType(e.target.value)} onKeyDown={onKeyDown} onBlur={() => { if (text.trim()) add(text); }} />}
      </div>
      {more.length && !full ? (
        <div className="tags-more" role="group" aria-label="Hashtags you already use">
          {more.map(t => <button key={t} onClick={() => setTags(c.id, [...tags, t])}><Icon n="plus" c="s14" />#{t}</button>)}
        </div>
      ) : null}
      <p className="tags-note">{full ? `That's the most a chat can have (${MAX_TAGS}).` : "Type # in Search to find people by these. Only you see them."}</p>
    </div>
  );
}
