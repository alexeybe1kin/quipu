/* Inbox tab: header with modes pill, search with sort, filter segments, live capsule, banners and chat rows. */
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { goTab, openSheet, setFolder, setList, toggleEm, togglePf } from "../state/actions";
import { appsOn, cx, pfsOf, visibleChats } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView, Folder } from "../state/store";
import type { ChatListDef, Platform } from "../core/types";
import { ME } from "./Avatar";
import { BridgeBanner, ModeBanner, ModePill } from "./Banners";
import { ChatRow } from "./ChatRow";
import { Icon, Logo, PF, PF_KEYS } from "./Icons";
import { LiveCapsule } from "./LiveCapsule";
import { openListEditor } from "../state/listActions";

/** One scrolling row of filter chips; the right edge fades while more chips are hidden. */
function ChipRow({ label, cls, children }: { label: string; cls?: string; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  const fade = () => { const n = nav.current; if (n) setMore(n.scrollLeft + n.clientWidth < n.scrollWidth - 2); };
  useLayoutEffect(fade);
  useLayoutEffect(() => {
    window.addEventListener("resize", fade);
    return () => window.removeEventListener("resize", fade);
  }, []);
  return <nav ref={nav} className={cx("seg", cls, more && "more")} aria-label={label} onScroll={fade}>{children}</nav>;
}

/** Filters that combine, in two short rows: apps (on/off switches, all on = every app), then All / Unread / Groups and the owner's lists. */
function Segments() {
  const s = useStore();
  const inbox = s.chats.filter(c => !c.archived);
  const base = inbox.filter(c => appsOn(s, c));
  const unread = (cs: ChatView[]) => cs.filter(c => c.unread && !c.muted).length;
  const seg = (id: Folder, label: string, n = 0) => (
    <button key={id} className={cx(s.folder === id && "on")} onClick={() => setFolder(id)}>{label}{n ? <small>{n}</small> : null}</button>
  );
  const appSwitch = (pf: Platform) => {
    const on = !s.pfOff.includes(pf), n = unread(inbox.filter(c => pfsOf(c).includes(pf)));
    return (
      <button key={pf} className={cx("lgo", "pfsw", !on && "off", n > 0 && on && "has")} onClick={() => togglePf(pf)}
        role="switch" aria-checked={on} aria-label={`${PF[pf].name}${n ? `, ${n} unread` : ""}`}><Logo pf={pf} /></button>
    );
  };
  /* Tap a list to choose it, tap it again to show every chat; hold it (or the pencil) to edit. */
  const listSeg = (l: ChatListDef) => {
    const on = s.list === l.id, ids = new Set(l.chats), n = unread(base.filter(c => ids.has(c.id)));
    return (
      <button key={l.id} className={cx(on && "on")} onClick={() => setList(l.id)}
        onContextMenu={e => { e.preventDefault(); openListEditor(l.id); }}
        aria-pressed={on} aria-label={`${l.name}${n ? `, ${n} unread` : ""}`}>{l.name}{n ? <small>{n}</small> : null}</button>
    );
  };
  const chosen = s.lists.find(l => l.id === s.list);
  return (
    <div className="segrows">
      <ChipRow label="Apps" cls="apps">{PF_KEYS.map(appSwitch)}</ChipRow>
      <ChipRow label="Filter and lists">
        {seg("all", "All")}{seg("unread", "Unread", unread(base))}{seg("groups", "Groups", unread(base.filter(c => c.group)))}
        <span className="segdiv" aria-hidden="true" />
        {s.lists.map(listSeg)}
        {chosen ? <button className="segadd" onClick={() => openListEditor(chosen.id)} aria-label={`Edit ${chosen.name}`}><Icon n="pencil" c="s18" /></button> : null}
        {s.lists.length
          ? <button className="segadd" onClick={() => openListEditor()} aria-label="New list"><Icon n="plus" c="s18" /></button>
          : <button className="segnew" onClick={() => openListEditor()}><Icon n="plus" c="s18" />List</button>}
      </ChipRow>
    </div>
  );
}

/** Flags that mean someone is waiting on the owner or going quiet (set by social-core's AI step). */
const WAITING = new Set(["urg", "wait", "seen", "new", "quiet"]);

/** The row above the chats that opens the Archived list (only when something is archived). */
function ArchivedRow() {
  const s = useStore();
  const archived = s.chats.filter(c => c.archived);
  if (!archived.length) return null;
  const unread = archived.filter(c => c.unread && !c.muted).length;
  return (
    <button className="archrow press" onClick={() => setFolder("archived")} aria-label={`Archived, ${archived.length} ${archived.length === 1 ? "chat" : "chats"}${unread ? `, ${unread} unread` : ""}`}>
      <span className="ar-i"><Icon n="archive" c="s20" /></span><b>Archived</b>
      {unread ? <span className="ar-n">{unread}</span> : <span className="ar-n dim">{archived.length}</span>}
    </button>
  );
}

/** The Archived list: archived chats only, with a way back. */
function ArchivedList() {
  const s = useStore();
  return (
    <div className="scroll" id="list">
      <div className="top">
        <header className="lt">
          <button className="gc glass press" onClick={() => setFolder("all")} aria-label="Back to Inbox"><Icon n="back" /></button>
          <h1>Archived</h1>
        </header>
        <p className="archnote">These chats stay archived when new messages arrive. Archiving here does not archive them on the phone.</p>
      </div>
      {visibleChats(s).map(c => <ChatRow key={c.id} c={c} />)}
      {visibleChats(s).length ? null : <p className="hint">No archived chats</p>}
    </div>
  );
}

export function ChatList() {
  const s = useStore();
  const waiting = s.chats.filter(c => c.flag && WAITING.has(c.flag) && !c.archived);
  if (s.folder === "archived") return <ArchivedList />;
  return (
    <div className="scroll" id="list">
      <div className="top">
        <header className="lt">
          <button className="me press" onClick={() => goTab("profile")} aria-label="Your profile"><img src={ME} alt="" /></button>
          <h1>Inbox</h1><ModePill />
          <button className="gc glass press" onClick={() => openSheet("new")} aria-label="New message"><Icon n="plus" /></button>
        </header>
        <label className="srch"><Icon n="search" c="s20" /><input placeholder="Search chats" aria-label="Search chats" />
          <button className="sortb" onClick={e => { e.preventDefault(); openSheet("sort"); }} aria-label="Sort"><Icon n="sort" c="s20" /></button></label>
        <Segments />
      </div>
      <LiveCapsule open={s.emOpen} onToggle={toggleEm} />
      <ModeBanner /><BridgeBanner />
      {waiting.length ? <button className="waitline" onClick={() => openSheet("attn")}><Icon n="clock" c="s18" />
        <span><b>{waiting.length} waiting on you</b> · {waiting.map(c => c.name).join(", ")}</span><Icon n="chev" c="s18 rot" /></button> : null}
      {s.folder === "all" && !s.list && !s.pfOff.length ? <ArchivedRow /> : null}
      {visibleChats(s).map(c => <ChatRow key={c.id} c={c} />)}
      <p className="hint">Swipe a chat to mark read or mute. Hold it for more</p>
    </div>
  );
}
