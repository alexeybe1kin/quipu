/* Home: Needs you (an emergency, people waiting for your answer), New people (strangers who wrote first, with their
   catfish check) and Same person? (accounts on different apps that may be one person; chats always stay separate). One status line says who can reach you and whether every app is connected. */
import { useState } from "react";
import type { ReactNode } from "react";
import { openChat, openPage, openSheet } from "../state/actions";
import { useNewPeople } from "../state/checkActions";
import { answerMatch, useMatches } from "../state/matchActions";
import { REACH, chatById, cx, isEm, last, linkedBridges } from "../state/selectors";
import { useStore } from "../state/store";
import type { MatchAsk, MatchSide, NewPerson } from "../core/types";
import { Avatar } from "./Avatar";
import { ModePill } from "./Banners";
import { Icon, PF, Pfb } from "./Icons";
import { LiveCapsule } from "./LiveCapsule";
import { previewLine } from "./format";

const RISK = { low: "Looks real", mid: "Be careful", high: "Likely fake" } as const;

function Section({ title, n, children }: { title: string; n: number; children: ReactNode }) {
  return (
    <section className="hsec">
      <h4 className="hh">{title}{n ? <span className="hn">{n}</span> : null}</h4>
      {children}
    </section>
  );
}

function Row({ id, b, bCls, btn, act }: { id: string; b: ReactNode; bCls?: string; btn: string; act: () => void }) {
  const c = chatById(useStore(), id);
  if (!c) return null;
  return (
    <div className="hr"><Avatar c={c} cls="xs" />
      <button className="hr-t" onClick={() => openChat(id)}>
        <span className="a"><b>{c.name}</b> {previewLine(last(c))}</span><span className={cx("b", bCls)}>{b}</span>
      </button>
      <button className="mini" onClick={act}>{btn}</button>
    </div>
  );
}

function NewRow({ p }: { p: NewPerson }) {
  const k = p.check;
  return <Row id={p.chat} b={k ? `${RISK[k.level]} · ${k.score}/100` : "Checking their photo and messages…"}
    bCls={cx("risk", k && `lv-${k.level}`)} btn={k ? "See why" : "Check"} act={() => openSheet("check", p.chat)} />;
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
  const fresh = (useNewPeople() ?? []).filter(p => chatById(s, p.chat));
  const asks = useMatches() ?? [];
  const em = s.chats.find(c => isEm(c, s));
  const waiting = s.chats.filter(c => c.suggest && !c.sugOff && c.id !== em?.id);
  const needs = (em ? 1 : 0) + waiting.length;
  const linked = linkedBridges(s);
  const down = linked.filter(x => !x.up).length;
  const reach = s.modes.reach === "all" ? "Everyone can reach you" : REACH[s.modes.reach].name;
  const apps = !linked.length ? "No apps connected" : down ? `${down} app${down === 1 ? "" : "s"} disconnected` : "All apps connected";
  const calm = !needs && !fresh.length && !asks.length;
  return (
    <div className="home"><div className="home-pad">
      {inPane ? <h1 className="htitle">Home</h1> : <header className="lt"><h1>Home</h1><ModePill /></header>}
      <p className="hstat"><button onClick={() => openSheet("modes")}>{reach}</button>{" · "}
        <button className={cx(down > 0 && "warn")} onClick={() => openPage("apps")}>{apps}</button></p>
      {calm ? <p className="hcalm">You're all caught up.</p> : null}
      {needs ? (
        <Section title="Needs you" n={needs}>
          {em ? <LiveCapsule open={emOpen} onToggle={() => setEmOpen(!emOpen)} /> : null}
          {waiting.map(c => <Row key={c.id} id={c.id} b={c.wait ?? "Waiting for your answer"} btn="Reply" act={() => openChat(c.id)} />)}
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
      {!fresh.length && !calm ? <p className="hnote"><Icon n="shield" c="s16" />When someone new writes, Quipu checks them for catfish signs here.</p> : null}
    </div></div>
  );
}
