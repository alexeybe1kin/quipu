/* Tapping an app this contact has no chat on (the app picker in the chat's top bar): find them there by user name or
   number, or pick them from that app's chats and contacts. The account joins the contact and the chat opens. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { ContactCandidate, Platform } from "../core/types";
import { openPage } from "../state/actions";
import { talkOn } from "../state/contactActions";
import { reason } from "../state/groupActions";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Face } from "./ContactSheet";
import { PF, Pfb } from "./Icons";

const SHOWN = 40;
/** What each app knows people by. No `ask`: the app can't be searched, only its existing chats can be picked. */
const HOW: Record<Platform, { ask?: string; hint: string; tel?: boolean }> = {
  wa: { ask: "Phone number with country code", hint: "Enter their phone number.", tel: true },
  ig: { ask: "User name or profile link", hint: "Enter their Instagram user name." },
  tg: { ask: "User name, or a saved number", hint: "Enter their Telegram user name. A phone number works only if it's in your Telegram contacts." },
  tt: { hint: "Quipu can't search TikTok. Write to them once in the TikTok app, then pick the chat here." },
  mx: { hint: "Pick their chat." },
};

export function AddAppSheet({ c, pf }: { c: ChatView; pf: Platform }) {
  const bridge = useStore().bridges.find(b => b.pf === pf);
  const app = PF[pf].name;
  if (!bridge || bridge.unlinked) return (
    <>
      <h3>Talk to {c.name} on {app}</h3>
      <p className="sd">Your {app} isn't connected to Quipu yet. Connect it first, then come back here.</p>
      <button className="done" onClick={() => openPage("apps")}>Connect {app}</button>
    </>
  );
  return <Find c={c} pf={pf} user={c.peer ?? ""} />;
}

function Find({ c, pf, user }: { c: ChatView; pf: Platform; user: string }) {
  const app = PF[pf].name, how = HOW[pf];
  const [q, setQ] = useState("");
  const [all, setAll] = useState<ContactCandidate[] | null>(null);
  const [found, setFound] = useState<ContactCandidate | null>(null);
  const [busy, setBusy] = useState<"find" | "open" | null>(null);
  const [why, setWhy] = useState("");

  useEffect(() => {
    let live = true;
    getBackend().then(async b => {
      const [people, card] = await Promise.all([b.linkCandidates(user).catch(() => []), b.contact(user).catch(() => null)]);
      if (!live) return;
      // Already on the contact card but never written to: offered first.
      const linked = (card?.accounts ?? []).filter(a => a.pf === pf && !a.chat);
      setAll([...linked, ...people.filter(x => x.pf === pf)]);
    }).catch(() => { if (live) setAll([]); });
    return () => { live = false; };
  }, [user, pf]);

  const text = q.trim(), low = text.toLowerCase().replace(/^@/, "");
  async function find() {
    if (!text || busy || !how.ask) return;
    setBusy("find"); setWhy(""); setFound(null);
    try { setFound(await (await getBackend()).findPerson(text, pf)); }
    catch (e) { setWhy(reason(e, "Couldn't look that up. Try again")); }
    setBusy(null);
  }
  async function open(x: ContactCandidate) {
    if (busy) return;
    setBusy("open"); setWhy("");
    try { await talkOn(c, x); }
    catch (e) { setWhy(reason(e, "Couldn't open the chat. Try again")); setBusy(null); }
  }
  const list = (all ?? []).filter(x => !low || x.name.toLowerCase().includes(low) || x.handle?.toLowerCase().includes(low));
  const row = (x: ContactCandidate) => (
    <button key={x.user} className="srow" disabled={!!busy} onClick={() => void open(x)}>
      <Face photo={x.photo} name={x.name} cls="xs" />
      <span><div className="t" dir="auto">{x.name}</div><div className="d">{[x.handle, x.chat ? "You have a chat" : "No chat yet"].filter(Boolean).join(" · ")}</div></span>
      <Pfb pf={x.pf} size={22} />
    </button>
  );

  return (
    <>
      <h3>Talk to {c.name} on {app}</h3>
      <p className="sd">{how.hint}{how.ask ? " Nothing is sent until you write." : ""}</p>
      <form className="lk-find" onSubmit={e => { e.preventDefault(); void find(); }}>
        <input value={q} onChange={e => { setQ(e.target.value); setFound(null); setWhy(""); }} readOnly={!!busy} autoFocus={!!how.ask}
          dir="auto" inputMode={how.tel ? "tel" : "text"} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          enterKeyHint="search" placeholder={how.ask ?? `Search your ${app} chats`} aria-label={how.ask ? `${c.name}'s ${app}: ${how.ask}` : `Search your ${app} chats`} />
        {how.ask ? <button type="submit" className="mini" disabled={!text || !!busy} aria-busy={busy === "find"}>{busy === "find" ? "Looking…" : "Find"}</button> : null}
      </form>
      {why ? <div className="lk-why" role="alert">{why}</div> : null}
      {busy === "open" ? <div className="cempty" aria-busy="true">Opening the chat…</div> : null}
      {found && busy !== "open" ? <>
        <div className="srow"><Face photo={found.photo} name={found.name} cls="xs" />
          <span><div className="t" dir="auto">{found.name}</div><div className="d">{found.handle ?? app}</div></span><Pfb pf={pf} size={22} /></div>
        <button className="done" onClick={() => void open(found)}>That's {c.name}. Open chat</button>
      </> : null}
      {found || busy === "open" ? null : all === null ? <div className="cempty" aria-busy="true">Loading your {app} contacts…</div>
        : list.length ? <>
            <div className="sec">{how.ask ? "Or pick from" : "From"} your {app} chats and contacts</div>
            {list.slice(0, SHOWN).map(row)}
            {list.length > SHOWN ? <div className="cempty">{list.length - SHOWN} more. Type a name to narrow it down</div> : null}
          </>
        : how.ask ? null : <div className="cempty">{low ? "No chat by that name" : `No ${app} chats here yet`}</div>}
    </>
  );
}
