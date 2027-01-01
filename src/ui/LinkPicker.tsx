/* Picking the account to link to a person (contact card > Link an account): everyone from the connected
   apps' address books and chats, filtered as the owner types; or a phone number or profile link pasted in
   the same box, which the server looks up on that app. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { ContactCandidate } from "../core/types";
import { reason } from "../state/groupActions";
import { groupPeople } from "../state/people";
import { useStore } from "../state/store";
import { PF, Pfb } from "./Icons";
import { Face } from "./ContactSheet";

const SHOWN = 60;
/** A phone number or a link, not a name to filter by: digits and phone punctuation, or something with a dot-slash. */
const pasted = (q: string) => /^[\d\s+().-]{7,}$/.test(q) || /(instagram\.com|tiktok\.com|wa\.me|whatsapp\.com)\//i.test(q) || /^@[\w.]+$/.test(q);

export function LinkPicker({ user, who, onPick }: { user: string; who: string; onPick: (x: ContactCandidate) => void }) {
  const s = useStore();
  const [all, setAll] = useState<ContactCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<ContactCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");

  useEffect(() => {
    let live = true;
    getBackend().then(b => b.linkCandidates(user)).then(l => { if (live) setAll(l); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [user]);

  const text = q.trim();
  const lookUp = pasted(text);
  async function find() {
    if (!lookUp || busy) return;
    setBusy(true); setWhy(""); setFound(null);
    try { setFound(await (await getBackend()).findPerson(text)); }
    catch (e) { setWhy(reason(e, "Couldn't look that up. Try again")); }
    setBusy(false);
  }
  const low = text.toLowerCase();
  /* People you know first; someone without a chat comes from an address book, so you know them. */
  const strangers = new Set(groupPeople(s.chats, s.order).others.map(c => c.id));
  const far = (x: ContactCandidate) => Number(!!x.chat && strangers.has(x.chat));
  const list = (all ?? []).filter(x => !low || lookUp || x.name.toLowerCase().includes(low)).sort((a, b) => far(a) - far(b));
  const row = (x: ContactCandidate, key: string) => (
    <button key={key} className="srow" onClick={() => onPick(x)}>
      <Face photo={x.photo} name={x.name} cls="xs" />
      <span><div className="t" dir="auto">{x.name}</div><div className="d">{PF[x.pf]?.name ?? "Chat"}{x.chat ? "" : " · no chat yet"}</div></span>
      <Pfb pf={x.pf} size={22} />
    </button>
  );

  return (
    <>
      <form className="lk-find" onSubmit={e => { e.preventDefault(); void find(); }}>
        <input value={q} onChange={e => { setQ(e.target.value); setFound(null); setWhy(""); }} dir="auto" autoComplete="off" enterKeyHint="search"
          placeholder="Search, or paste a number or profile link" aria-label={`Find ${who}'s other account: a name, a phone number or a profile link`} />
        {lookUp ? <button type="submit" className="mini" disabled={busy} aria-busy={busy}>{busy ? "Looking…" : "Find"}</button> : null}
      </form>
      {why ? <div className="lk-why" role="alert">{why}</div> : null}
      {found ? row(found, "found") : null}
      {lookUp ? (found || why || busy ? null : <div className="cempty">Press Find to look this up</div>)
        : failed ? <div className="cempty">Couldn't load your contacts</div>
        : all === null ? <div className="cempty" aria-busy="true">Loading your contacts…</div>
        : list.length === 0 ? <div className="cempty">{low ? "Nobody by that name. Paste their number or profile link instead" : "No other contacts to link"}</div>
        : <>
            {list.slice(0, SHOWN).map(x => row(x, x.user))}
            {list.length > SHOWN ? <div className="cempty">{list.length - SHOWN} more. Type a name to narrow it down</div> : null}
          </>}
    </>
  );
}
