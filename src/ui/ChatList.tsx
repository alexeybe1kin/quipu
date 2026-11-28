/* Inbox tab: header with modes pill, search with sort, filter segments, live capsule, banners and chat rows. */
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { goTab, openSheet, setFolder, toggleEm } from "../state/actions";
import { cx, pfsOf, visibleChats } from "../state/selectors";
import { useStore } from "../state/store";
import type { Folder } from "../state/store";
import type { ChatListDef, Platform } from "../core/types";
import { ME } from "./Avatar";
import { BridgeBanner, ModeBanner, ModePill } from "./Banners";
import { ChatRow } from "./ChatRow";
import { Icon, Logo, PF, PF_KEYS } from "./Icons";
import { LiveCapsule } from "./LiveCapsule";
import { openListEditor } from "../state/listActions";

/** One scrolling row of filter chips; the right edge fades while more chips are hidden. */
function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  const fade = () => { const n = nav.current; if (n) setMore(n.scrollLeft + n.clientWidth < n.scrollWidth - 2); };
  useLayoutEffect(fade);
  useLayoutEffect(() => {
    window.addEventListener("resize", fade);
    return () => window.removeEventListener("resize", fade);
  }, []);
  return <nav ref={nav} className={cx("seg", more && "more")} aria-label={label} onScroll={fade}>{children}</nav>;
}

/** Two rows of filters: apps and the owner's lists first, then All, Unread and Groups. */
function Segments() {
  const s = useStore();
  const inbox = s.chats.filter(c => !c.archived);
  const unreadIn = (f: "unread" | "groups" | Platform) =>
    inbox.filter(c => c.unread && !c.muted && (f === "unread" || (f === "groups" ? c.group : pfsOf(c).includes(f)))).length;
  const seg = (id: Folder, label: string, n = 0) => (
    <button key={id} className={cx(s.folder === id && "on")} onClick={() => setFolder(id)}>{label}{n ? <small>{n}</small> : null}</button>
  );
  const lseg = (pf: Platform) => {
    const n = unreadIn(pf), on = s.folder === pf;
    return (
      <button key={pf} className={cx("lgo", on && "on", n > 0 && "has")} onClick={() => setFolder(pf)}
        aria-label={`${PF[pf].name}${n ? `, ${n} unread` : ""}`} style={on ? { color: PF[pf].color } : undefined}><Logo pf={pf} /></button>
    );
  };
  /* The owner's lists: tap to filter, tap again (or right-click / long-press) to edit. */
  const listSeg = (l: ChatListDef) => {
    const f: Folder = `list:${l.id}`, on = s.folder === f, ids = new Set(l.chats);
    const n = inbox.filter(c => ids.has(c.id) && c.unread && !c.muted).length;
    return (
      <button key={f} className={cx(on && "on")} onClick={() => (on ? openListEditor(l.id) : setFolder(f))}
        onContextMenu={e => { e.preventDefault(); openListEditor(l.id); }}
        aria-label={`${l.name}${n ? `, ${n} unread` : ""}${on ? ". Tap to edit" : ""}`}>{l.name}{n ? <small>{n}</small> : null}</button>
    );
  };
  return (
    <div className="segrows">
      <ChipRow label="Apps and lists">
        {PF_KEYS.map(lseg)}
        {s.lists.map(listSeg)}
        <button className="segadd" onClick={() => openListEditor()} aria-label="New list"><Icon n="plus" c="s18" /></button>
      </ChipRow>
      <ChipRow label="Filter">
        {seg("all", "All")}{seg("unread", "Unread", unreadIn("unread"))}{seg("groups", "Groups", unreadIn("groups"))}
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
      {s.folder === "all" ? <ArchivedRow /> : null}
      {visibleChats(s).map(c => <ChatRow key={c.id} c={c} />)}
      <p className="hint">Swipe a chat to mark read or mute. Hold it for more</p>
    </div>
  );
}
