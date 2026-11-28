/* Pieces inside a bubble: text with clickable links, the reply quote, the link card and the reaction chips. */
import type { LinkPreview, Message, Reaction } from "../core/types";
import { jumpTo, react, vote } from "../state/msgActions";
import type { ChatView } from "../state/store";
import { KIND_LABEL, domainOf, nameColor, safeUrl } from "./format";

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/gi;

/** Text with http(s) links turned into links that open in a new tab. */
export function Linked({ t }: { t: string }) {
  const parts = t.split(URL_RE);
  return <>{parts.map((p, i) => (i % 2 === 1
    ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{p}</a>
    : p))}</>;
}

/** Who wrote the quoted message: the server's name, else what the loaded original says, else "You". */
function quoteWho(c: ChatView, m: Message): string {
  const r = m.reply;
  if (r?.who) return r.who;
  const orig = r ? c.msgs.find(x => x.id === r.id) : undefined;
  if (!orig) return "You";
  return orig.me ? "You" : orig.who || c.name;
}

export function ReplyQuote({ c, m }: { c: ChatView; m: Message }) {
  const r = m.reply;
  if (!r) return null;
  const who = quoteWho(c, m);
  const line = r.t || (r.kind ? KIND_LABEL[r.kind] : "Message");
  return (
    <button className="rq" style={{ ["--qc" as string]: nameColor(who) }} onClick={e => { e.stopPropagation(); jumpTo(r.id); }}
      aria-label={`Reply to ${who}: ${line}. Show the message`}>
      <span className="rq-w">{who}</span><span className="rq-t" dir="auto">{line}</span>
    </button>
  );
}

export function LinkCard({ p }: { p: LinkPreview }) {
  if (!safeUrl(p.url)) return null;
  return (
    <a className="lp" href={p.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>
      {p.img && (safeUrl(p.img) || p.img.startsWith("data:image/")) ? <img src={p.img} alt="" loading="lazy" /> : null}
      <span className="lp-d">{domainOf(p.url)}</span>
      {p.title ? <span className="lp-t" dir="auto">{p.title}</span> : null}
      {p.desc ? <span className="lp-x" dir="auto">{p.desc}</span> : null}
    </a>
  );
}

export function Reactions({ chatId, m }: { chatId: string; m: Message }) {
  const list: Reaction[] = m.reacts ?? [];
  if (!list.length) return null;
  return (
    <div className="rx">
      {list.map(r => (
        <button key={r.k} className={r.me ? "on" : ""} aria-pressed={!!r.me} onClick={() => react(chatId, m.id, r.k)}
          aria-label={`${r.k} ${r.n}${r.me ? ", yours. Remove" : ". Add yours"}`}>
          <span className="rx-k">{r.k}</span>{r.n > 1 ? <span className="rx-n">{r.n}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** A poll: tap an option to vote (WhatsApp-style bars show how the votes split). */
export function PollCard({ chatId, m }: { chatId: string; m: Message }) {
  const p = m.poll;
  if (!p) return null;
  const top = Math.max(1, ...p.opts.map(o => o.n));
  return (
    <div className="poll" dir="auto">
      <div className="poll-q">{p.q}</div>
      <div className="poll-h">{p.multi ? "Select one or more" : "Select one"}</div>
      {p.opts.map(o => (
        <button key={o.id} type="button" className={o.me ? "poll-o on" : "poll-o"} aria-pressed={!!o.me} disabled={m.deleted}
          onClick={e => { e.stopPropagation(); vote(chatId, m, o.id); }}>
          <span className={p.multi ? "poll-box sq" : "poll-box"} aria-hidden="true" />
          <span className="poll-t">{o.t}</span>
          <span className="poll-n">{o.n}</span>
          <span className="poll-bar" aria-hidden="true"><i style={{ width: `${(o.n / top) * 100}%` }} /></span>
        </button>
      ))}
      <div className="poll-f">{p.voters === 1 ? "1 vote" : `${p.voters} votes`}</div>
    </div>
  );
}
