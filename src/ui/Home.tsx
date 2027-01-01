/* Home: the daily recap, Waiting on you (an emergency, then people whose last message is unanswered), Coming up (dates people mentioned: a birthday, an exam, a flight), New people (strangers who wrote first, with their
   scam check, Trust / Be careful and a close button) and Same person? (accounts on different apps that may be one person; chats always stay separate). One status line says who can reach you and whether every app is connected. */
import { useState } from "react";
import type { ReactNode } from "react";
import { openChat, openPage, openSheet } from "../state/actions";
import { useNewPeople } from "../state/checkActions";
import { useDates } from "../state/dateActions";
import { answerMatch, useMatches } from "../state/matchActions";
import { REACH, chatById, cx, isEm, last, linkedBridges } from "../state/selectors";
import { hideFromHome, trustFromHome } from "../state/trustActions";
import { useStore } from "../state/store";
import type { MatchAsk, MatchSide, NewPerson } from "../core/types";
import { Avatar } from "./Avatar";
import { ModePill } from "./Banners";
import { HeadNav, MeButton } from "./HeadNav";
import { Icon, PF, Pfb } from "./Icons";
import { LiveCapsule } from "./LiveCapsule";
import { DateRow } from "./HomeDates";
import { RecapCard, WaitingList, waitingOnYou } from "./HomeRecap";
import { useRecap } from "../state/recapActions";
import { previewLine } from "./format";

const RISK = { low: "Low scam risk", mid: "Some scam signs", high: "Likely a scam" } as const;

function Section({ title, n, children }: { title: string; n: number; children: ReactNode }) {
  return (
    <section className="hsec">
      <h4 className="hh">{title}{n ? <span className="hn">{n}</span> : null}</h4>
      {children}
    </section>
  );
}

/** A new person: their scam risk, See why, Trust / Be careful, and × to hide them from Home. */
function NewRow({ p }: { p: NewPerson }) {
  const c = chatById(useStore(), p.chat);
  if (!c) return null;
  const k = p.check;
  const careful = c.trust === "careful";
  return (
    <div className="hr nr"><Avatar c={c} cls="xs" />
      <button className="hr-t" onClick={() => openChat(c.id)}>
        <span className="a"><b>{c.name}</b> {previewLine(last(c))}</span>
        <span className={cx("b risk", k && `lv-${k.level}`)}>{careful ? <em className="nr-tag">Careful</em> : null}
          {k ? `${RISK[k.level]} · ${k.score}/100` : "Checking their messages and photo…"}</span>
      </button>
      <div className="nr-btns">
        <button className="mini" onClick={() => openSheet("check", c.id)}>{k ? "See why" : "Check"}</button>
        <button className="mini" onClick={() => trustFromHome(c.id, "trusted")}>Trust</button>
        {careful ? null : <button className="mini" onClick={() => trustFromHome(c.id, "careful")}>Be careful</button>}
      </div>
      <button className="ib nr-x" onClick={() => hideFromHome(c.id)} aria-label="Hide from Home"><Icon n="close" c="s18" /></button>
    </div>
  );
}

/** A side's photo (or initial) with its app badge; the side's own photo, since the two accounts are different chats. */
function SideFace({ x }: { x: MatchSide }) {
  const [broken, setBroken] = useState(false);
  const face = x.photo && !broken ? <img src={x.photo} alt="" loading="lazy" onError={() => setBroken(true)} /> : x.name[0];
  return <span className="av xs">{face}<Pfb pf={x.pf} /></span>;
}

function SideName({ x }: { x: MatchSide }) {
  return <button className="mt-n" onClick={() => openChat(x.chat)}><b>{x.name}</b> on {PF[x.pf].name}</button>;
}

function MatchRow({ m }: { m: MatchAsk }) {
  return (
    <div className="hr mt">
      <span className="mt-av"><SideFace x={m.a} /><SideFace x={m.b} /></span>
      <div className="mt-t">
        <span className="a"><SideName x={m.a} /> and <SideName x={m.b} /></span>
        <span className="b">{m.reason}</span>
      </div>
      <div className="mt-btns">
        <button className="mini" onClick={() => void answerMatch(m.id, true)}>Same person</button>
        <button className="mini" onClick={() => void answerMatch(m.id, false)}>Not the same</button>
      </div>
    </div>
  );
}

export function Home({ inPane }: { inPane: boolean }) {
  const s = useStore();
  const [emOpen, setEmOpen] = useState(true);
  const fresh = (useNewPeople() ?? []).filter(p => { const c = chatById(s, p.chat); return !!c && c.trust !== "trusted" && !c.scamHidden; });
  const asks = useMatches() ?? [];
  const dates = (useDates() ?? []).filter(d => !!chatById(s, d.chat));
  const em = s.chats.find(c => isEm(c, s));
  const recap = useRecap();
  const waiting = waitingOnYou(s, recap, new Set([...(em ? [em.id] : []), ...fresh.map(p => p.chat)]));
  const needs = (em ? 1 : 0) + waiting.length;
  const linked = linkedBridges(s);
  const down = linked.filter(x => !x.up).length;
  const reach = s.modes.reach === "all" ? "Everyone can reach you" : REACH[s.modes.reach].name;
  const apps = !linked.length ? "No apps connected" : down ? `${down} app${down === 1 ? "" : "s"} disconnected` : "All apps connected";
  const calm = !needs && !fresh.length && !asks.length && !dates.length;
  return (
    <div className="home"><div className="home-pad">
      {inPane ? <h1 className="htitle">Home</h1> : <header className="lt"><MeButton /><h1>Home</h1><ModePill /><HeadNav /></header>}
      <p className="hstat"><button onClick={() => openSheet("modes")}>{reach}</button>{" · "}
        <button className={cx(down > 0 && "warn")} onClick={() => openPage("apps")}>{apps}</button></p>
      <RecapCard st={recap} />
      {calm ? <p className="hcalm">You're all caught up.</p> : null}
      {needs ? (
        <Section title="Waiting on you" n={needs}>
          {em ? <LiveCapsule open={emOpen} onToggle={() => setEmOpen(!emOpen)} /> : null}
          <WaitingList list={waiting} />
        </Section>
      ) : null}
      {dates.length ? (
        <Section title="Coming up" n={dates.length}>
          {dates.map(d => <DateRow key={d.id} d={d} />)}
        </Section>
      ) : null}
      {fresh.length ? (
        <Section title="New people" n={fresh.length}>
          {fresh.map(p => <NewRow key={p.chat} p={p} />)}
        </Section>
      ) : null}
      {asks.length ? (
        <Section title="Same person?" n={asks.length}>
          {asks.map(m => <MatchRow key={m.id} m={m} />)}
        </Section>
      ) : null}
      {!fresh.length && !calm ? <p className="hnote"><Icon n="shield" c="s16" />When someone new writes, Quipu checks them for scam signs here.</p> : null}
    </div></div>
  );
}
