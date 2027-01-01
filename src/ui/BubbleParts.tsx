/* Pieces inside a bubble: text with clickable links, the reply quote, the link card and the reaction chips. */
import { useState } from "react";
import type { ReactNode } from "react";
import type { LinkPreview, Message, MsgTag, Reaction } from "../core/types";
import { openContact } from "../state/contactActions";
import { jumpTo, react, vote } from "../state/msgActions";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";
import { KIND_LABEL, domainOf, nameColor, safeUrl } from "./format";
import { Emo } from "./Emoji";

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/gi;

/** Text with http(s) links turned into links that open in a new tab. */
export function Linked({ t }: { t: string }) {
  const parts = t.split(URL_RE);
  return <>{parts.map((p, i) => (i % 2 === 1
    ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{p}</a>
    : <Emo key={i} t={p} />))}</>;
}

/** Accounts the bridges make for other people; a tagged Matrix id that is not one of these is the owner. */
const GHOST = /^@(whatsapp|instagram|meta|telegram|tiktok)_/;

/** Message text where each tagged person is a chip: their small photo and the name the owner knows them by.
 *  A tap opens their contact card. Tags are matched in the order they are written. */
export function Tagged({ t, tags }: { t: string; tags?: MsgTag[] }) {
  if (!tags?.length) return <Linked t={t} />;
  const mine = useStore().me.photo;
  const out: ReactNode[] = [];
  let rest = t;
  tags.forEach((g, i) => {
    const at = rest.indexOf(g.label);
    if (at < 0) return;
    if (at > 0) out.push(<Linked key={`t${i}`} t={rest.slice(0, at)} />);
    const photo = g.photo || (GHOST.test(g.user) ? undefined : mine); // not a bridged account: the owner
    out.push(
      <button key={`g${i}`} type="button" className="mention" onClick={e => { e.stopPropagation(); openContact(g.user); }} aria-label={`${g.name}. Open their contact card`}>
        {photo ? <img src={photo} alt="" loading="lazy" /> : <span className="mention-i" aria-hidden="true">{[...g.name][0]?.toUpperCase() ?? "?"}</span>}
        <span dir="auto">{g.name}</span>
      </button>,
    );
    rest = rest.slice(at + g.label.length);
  });
  if (rest) out.push(<Linked key="end" t={rest} />);
  return <>{out}</>;
}

/** Text with the words a starred message corrected: underlined where they are right, struck through where they were wrong. */
export function Corrected({ t, at, old }: { t: string; at: [number, number][]; old: boolean }) {
  const out: ReactNode[] = [];
  let from = 0;
  for (const [s, e] of at) {
    const word = t.slice(s, e);
    out.push(<Linked key={from} t={t.slice(from, s)} />, old ? <del key={`w${s}`} className="fixw">{word}</del> : <ins key={`w${s}`} className="fixw">{word}</ins>);
    from = e;
  }
  return <>{out}<Linked key="end" t={t.slice(from)} /></>;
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
      <span className="rq-w"><Emo t={who} /></span><span className="rq-t" dir="auto"><Emo t={line} /></span>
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
          <span className="rx-k"><Emo t={r.k} /></span>{r.n > 1 ? <span className="rx-n">{r.n}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** A poll, laid out like WhatsApp's: circle on the left, option text, count on the right, a bar for the split.
 *  The layout stays left-to-right in any language; only the texts follow their own direction. */
export function PollCard({ chatId, m }: { chatId: string; m: Message }) {
  const [open, setOpen] = useState(false);
  const p = m.poll;
  if (!p) return null;
  const top = Math.max(1, ...p.opts.map(o => o.n));
  return (
    <div className="poll" dir="ltr">
      <div className="poll-q" dir="auto">{p.q}</div>
      <div className="poll-h"><Icon n="checks" c="s16" />{p.old ? "Poll" : p.multi ? "Select one or more" : "Select one"}</div>
      {p.opts.map(o => (
        <button key={o.id} type="button" className={o.me ? "poll-o on" : "poll-o"} aria-pressed={!!o.me} disabled={m.deleted || p.old}
          aria-label={p.old ? o.t : `${o.t}, ${o.n === 1 ? "1 vote" : `${o.n} votes`}`}
          onClick={e => { e.stopPropagation(); vote(chatId, m, o.id); }}>
          <span className="poll-box" aria-hidden="true">{o.me ? <Icon n="check" c="s16" /> : null}</span>
          <span className="poll-t" dir="auto">{o.t}</span>
          {p.old ? null : <span className="poll-n">{o.n}</span>}
          {p.old ? null : <span className="poll-bar" aria-hidden="true"><i style={{ width: `${(o.n / top) * 100}%` }} /></span>}
          {open && !p.old ? <span className="poll-who" dir="auto">{o.who?.length ? o.who.join(", ") : "Nobody yet"}</span> : null}
        </button>
      ))}
      <div className="poll-f">
        <span>{p.old ? "Sent before polls worked here. Vote on your phone" : p.voters === 1 ? "1 person voted" : p.voters ? `${p.voters} people voted` : "No votes yet"}</span>
        {!p.old && p.voters ? (
          <button type="button" className="poll-v" aria-expanded={open} onClick={e => { e.stopPropagation(); setOpen(v => !v); }}>
            {open ? "Hide votes" : "View votes"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
