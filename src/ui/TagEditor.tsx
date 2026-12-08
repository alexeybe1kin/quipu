/* Tags on one chat (in the person sheet): the tags with a remove button each, a field to add one (Enter or a
   comma adds it), and tags already used on other chats to add with one tap. Search finds chats by these. */
import { useState } from "react";
import type { KeyboardEvent } from "react";
import { MAX_TAGS, MAX_TAG_CHARS, otherTags, setTags, tidyTag } from "../state/tagActions";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";

const SUGGEST = 8;

export function TagEditor({ c }: { c: ChatView }) {
  const tags = useStore().chatTags[c.id] ?? [];
  const [text, setText] = useState("");
  const full = tags.length >= MAX_TAGS;

  function add(raw: string) {
    const t = tidyTag(raw);
    setText("");
    if (!t || tags.includes(t) || full) return;
    setTags(c.id, [...tags, t]);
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
          <span key={t} className="tag">{t}
            <button aria-label={`Remove tag ${t}`} onClick={() => setTags(c.id, tags.filter(x => x !== t))}><Icon n="close" c="s14" /></button></span>
        ))}
        {full ? null : <input value={text} maxLength={MAX_TAG_CHARS + 1} placeholder={tags.length ? "Add a tag" : "Add a tag: gym, work, landlord…"}
          aria-label={`Add a tag to ${c.name}`} enterKeyHint="done" autoCapitalize="none"
          onChange={e => setText(e.target.value)} onKeyDown={onKeyDown} onBlur={() => { if (text.trim()) add(text); }} />}
      </div>
      {more.length && !full ? (
        <div className="tags-more" role="group" aria-label="Tags you already use">
          {more.map(t => <button key={t} onClick={() => setTags(c.id, [...tags, t])}><Icon n="plus" c="s14" />{t}</button>)}
        </div>
      ) : null}
      <p className="tags-note">{full ? `That's the most a chat can have (${MAX_TAGS}).` : "Search finds this chat by its tags. Only you see them."}</p>
    </div>
  );
}
