/* The one way Quipu shows a list of people or chats to pick from, like a phone's "Select contact" screen: title with a
   count and a search button, big rows with a photo and a name, then the people you talk to often, contacts and groups.
   People you don't know are folded away at the end. Fills the screen on phones. */
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { closeSheet } from "../state/actions";
import { byName, groupPeople, inOrder } from "../state/people";
import { cx, pfsOf } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import type { SavedContact } from "../core/types";
import { Avatar } from "./Avatar";
import { Face } from "./ContactSheet";
import { Icon, PF } from "./Icons";
import type { IconName } from "./Icons";

interface PeopleListProps {
  title: string;
  /** The line under the title; the number of contacts when left out. */
  sub?: string;
  chats: ChatView[];
  /** Ticked chats. Left out: tapping a row picks it right away. */
  picked?: string[];
  onPick: (id: string) => void;
  /** Contacts you have no chat with yet, listed among the others. */
  more?: SavedContact[];
  onMore?: (x: SavedContact) => void;
  /** Between the header and the list, hidden while searching. */
  children?: ReactNode;
  /** Stays at the bottom, like the Send button. */
  footer?: ReactNode;
  empty?: string;
}

const PAGE = 60;

export function PersonPick({ c, on, onClick }: { c: ChatView; on?: boolean; onClick: () => void }) {
  const apps = pfsOf(c).map(p => PF[p].name).join(" and ");
  return (
    <button className="pl-row" onClick={onClick} aria-label={`${c.name}, ${c.group ? "group on " : ""}${apps}`}
      {...(on === undefined ? {} : { role: "checkbox", "aria-checked": on })}>
      <Avatar c={c} cls="md" pf={c.cur || c.pf} ring={false} />
      <span className="pl-name" dir="auto">{c.name}</span>
      {on === undefined ? null : <span className={cx("pl-tick", on && "on")}>{on ? <Icon n="check" c="s16" /> : null}</span>}
    </button>
  );
}

/** A contact without a chat. Someone only the phone knows shows their number, since no app says who they are. */
function MoreRow({ x, onClick }: { x: SavedContact; onClick: () => void }) {
  return (
    <button className="pl-row" onClick={onClick} aria-label={`${x.name}, ${x.pf ? PF[x.pf].name : x.phone ?? "phone"}, no chat yet`}>
      <Face photo={x.photo} name={x.name} cls="md" pf={x.pf} />
      <span className="pl-two"><span className="pl-name" dir="auto">{x.name}</span>{x.pf ? null : <span className="pl-sub">{x.phone}</span>}</span>
    </button>
  );
}

/** An action above the people, with a round icon the size of their photos. */
export function PickAction({ icon, t, onClick }: { icon: IconName; t: string; onClick: () => void }) {
  return <button className="pl-row act" onClick={onClick}><span className="pl-ic"><Icon n={icon} /></span><span className="pl-name">{t}</span></button>;
}

export function PeopleList({ title, sub, chats, picked, onPick, more = [], onMore, children, footer, empty = "Nobody here yet" }: PeopleListProps) {
  const { order } = useStore();
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const [max, setMax] = useState(PAGE);
  /* Ticked before this opened: they start the list. What you tick now stays where it is, so rows don't jump. */
  const [first] = useState(() => new Set(picked));
  const box = useRef<HTMLInputElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (finding) box.current?.focus(); else if (was.current) btn.current?.focus();
    was.current = finding;
  }, [finding]);

  const g = groupPeople(chats, order);
  const on = (c: ChatView) => (picked ? picked.includes(c.id) : undefined);
  const row = (c: ChatView) => <PersonPick key={c.id} c={c} on={on(c)} onClick={() => onPick(c.id)} />;
  const need = q.trim().toLowerCase();
  const extra = (x: SavedContact) => <MoreRow key={x.user ?? x.phone} x={x} onClick={() => onMore?.(x)} />;
  const number = need.replace(/[^\d]/g, "");
  const fits = (x: SavedContact) => x.name.toLowerCase().includes(need) || (number.length > 2 && !!x.phone?.includes(number));
  const known = [...g.often, ...g.contacts].filter(c => c.name.toLowerCase().includes(need));
  const hits = need ? [...known.map(row), ...more.filter(fits).map(extra), ...[...g.groups, ...g.others].filter(c => c.name.toLowerCase().includes(need)).map(row)] : [];
  const top = inOrder(g).filter(c => first.has(c.id) || (on(c) && g.others.includes(c)));
  const rest = (l: ChatView[]) => l.filter(c => !top.includes(c));
  const part = (name: string, l: ReactNode[]) => (l.length ? <section aria-label={name}><div className="pl-sec">{name}</div>{l}</section> : null);
  const others = rest(g.others);
  const contacts = [...rest(g.contacts).map(c => ({ name: c.name, el: row(c) })), ...more.map(x => ({ name: x.name, el: extra(x) }))].sort(byName);
  const count = g.often.length + g.contacts.length + more.length;
  const stop = () => { setFinding(false); setQ(""); setMax(PAGE); };

  return (
    <div className="pl">
      <header className="pl-head">
        <button className={cx("pl-ib", !finding && "pl-back")} onClick={finding ? stop : closeSheet} aria-label={finding ? "Close search" : "Back"}><Icon n="back" /></button>
        {finding
          ? <input ref={box} value={q} onChange={e => { setQ(e.target.value); setMax(PAGE); }} placeholder="Search" aria-label="Search names and numbers" enterKeyHint="search" autoComplete="off" dir="auto" />
          : <div className="pl-title"><b>{title}</b><span>{sub ?? `${count} ${count === 1 ? "contact" : "contacts"}`}</span></div>}
        {finding ? null : <button ref={btn} className="pl-ib" onClick={() => setFinding(true)} aria-label="Search"><Icon n="search" /></button>}
      </header>
      {need ? (
        <>
          {hits.slice(0, max)}
          {hits.length > max ? <button className="pl-more" onClick={() => setMax(max + PAGE)}>Show more</button> : null}
          {hits.length ? null : <p className="pl-none">Nobody matches “{q.trim()}”</p>}
        </>
      ) : (
        <>
          {finding ? null : children}
          {part("Chosen", top.map(row))}
          {part("Frequently contacted", rest(g.often).map(row))}
          {part("Contacts", contacts.map(x => x.el))}
          {part("Groups", rest(g.groups).map(row))}
          {others.length ? (
            <section aria-label="Not in your contacts">
              <button className="pl-fold" onClick={() => setAll(!all)} aria-expanded={all}><span>Not in your contacts · {others.length}</span><Icon n="chev" c={all ? "s20 rot" : "s20"} /></button>
              {all ? others.slice(0, max).map(row) : null}
              {all && others.length > max ? <button className="pl-more" onClick={() => setMax(max + PAGE)}>Show more</button> : null}
            </section>
          ) : null}
          {chats.length ? null : <p className="pl-none">{empty}</p>}
        </>
      )}
      {footer ? <div className="pl-foot">{footer}</div> : null}
    </div>
  );
}
