/* Look up: where else this person's user name is a public account. Found accounts can be linked to the contact
   by hand; nothing is linked on its own, since a shared user name is not proof it is the same person. */
import { useState } from "react";
import { runLookup, setLinked, useLookup } from "../state/lookupActions";
import type { ChatView } from "../state/store";
import type { LookupHit } from "../core/types";
import { Icon } from "./Icons";

function HitRow({ c, h, linked }: { c: ChatView; h: LookupHit; linked: boolean }) {
  const note = h.state === "open" ? "This site doesn't say. Open it to see" : h.nameMatch ? "Shows the same name" : "Same user name";
  return (
    <div className="lk-row">
      <a className="lk-t" href={h.url} target="_blank" rel="noopener noreferrer">
        <b>{h.name}<span>@{h.handle}</span></b>
        <span>{h.title && h.state === "found" ? `${h.title} · ${note}` : note}</span></a>
      {h.state === "found"
        ? <button className="mini" onClick={() => void setLinked(c.id, h.url, !linked)}>{linked ? "Unlink" : "Link"}</button>
        : <Icon n="globe" c="s18" />}
    </div>
  );
}

export function LookupSheet({ c }: { c: ChatView }) {
  const v = useLookup(c.id);
  const [typed, setTyped] = useState("");
  const l = v?.lookup;
  const linked = new Set((v?.links ?? []).map(x => x.url));
  const found = l?.hits.filter(h => h.state === "found") ?? [];
  const open = l?.hits.filter(h => h.state === "open") ?? [];
  const none = l?.hits.filter(h => h.state === "none").map(h => h.name) ?? [];
  const go = () => void runLookup(c.id, typed.trim() || undefined);
  return (
    <>
      <h3>Look up {c.name}</h3>
      <p className="sd">Public accounts that use the same user name. A lead, not proof: you decide what is really them.</p>
      {v?.links.length ? <>
        <div className="sec">Linked to {c.name}</div>
        {v.links.map(x => (
          <div key={x.url} className="lk-row">
            <a className="lk-t" href={x.url} target="_blank" rel="noopener noreferrer"><b>{x.site}<span>@{x.handle}</span></b><span>{x.title || x.url}</span></a>
            <button className="mini" onClick={() => void setLinked(c.id, x.url, false)}>Unlink</button></div>
        ))}</> : null}
      {!v ? <p className="sd">Loading…</p> : v.running ? <p className="sd">Asking about 500 sites about {typed.trim() ? `@${typed.trim()}` : "their user name"}. This takes about a minute…</p> : null}
      {l && !v?.running ? <>
        {l.handles.length ? null : <p className="sd">{c.name}'s app gives no user name (WhatsApp only knows a phone number, and Quipu never searches by number). Type one below if you know it.</p>}
        {l.summary ? <p className="sd lk-sum"><Icon n="ai" c="s16" />{l.summary}</p> : null}
        {found.length ? <><div className="sec">Found for @{l.handles.join(", @")}</div>{found.map(h => <HitRow key={h.url} c={c} h={h} linked={linked.has(h.url)} />)}</> : null}
        {l.handles.length && !found.length ? <p className="sd">No public account found for @{l.handles.join(", @")} on the sites that answer.</p> : null}
        {open.length ? <><div className="sec">Check these yourself</div>{open.map(h => <HitRow key={h.url} c={c} h={h} linked={false} />)}</> : null}
        {none.length ? <p className="sd">No such account on {none.join(", ")}.</p> : null}
      </> : null}
      {v?.error ? <p className="hint">{v.error}</p> : null}
      <label className="lsname"><span>User name to search (empty: the one their app knows)</span>
        <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="like dana_k" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          onKeyDown={e => { if (e.key === "Enter") go(); }} aria-label="User name to search" /></label>
      <button className="done" disabled={!v || v.running} onClick={go}><Icon n="search" c="s18" />{v?.running ? "Looking…" : l ? "Look again" : "Look up"}</button>
      <p className="sd lk-foot">Searched with Maigret (open source). Only what people made public; a common user name can belong to someone else. No phone-number, address or leaked-data searches.</p>
    </>
  );
}
