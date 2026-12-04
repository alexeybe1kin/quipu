/* Home: two sections, nothing else. Needs you (an emergency, people waiting for your answer) and New people (strangers who
   wrote first, with their catfish check). One status line says who can reach you and whether every app is connected. */
import { useState } from "react";
import type { ReactNode } from "react";
import { openChat, openPage, openSheet } from "../state/actions";
import { useNewPeople } from "../state/checkActions";
import { REACH, chatById, cx, isEm, last, linkedBridges } from "../state/selectors";
import { useStore } from "../state/store";
import type { NewPerson } from "../core/types";
import { Avatar } from "./Avatar";
import { ModePill } from "./Banners";
import { Icon } from "./Icons";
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

export function Home({ inPane }: { inPane: boolean }) {
  const s = useStore();
  const [emOpen, setEmOpen] = useState(true);
  const fresh = (useNewPeople() ?? []).filter(p => chatById(s, p.chat));
  const em = s.chats.find(c => isEm(c, s));
  const waiting = s.chats.filter(c => c.suggest && !c.sugOff && c.id !== em?.id);
  const needs = (em ? 1 : 0) + waiting.length;
  const linked = linkedBridges(s);
  const down = linked.filter(x => !x.up).length;
  const reach = s.modes.reach === "all" ? "Everyone can reach you" : REACH[s.modes.reach].name;
  const apps = !linked.length ? "No apps connected" : down ? `${down} app${down === 1 ? "" : "s"} disconnected` : "All apps connected";
  const calm = !needs && !fresh.length;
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
      {!fresh.length && !calm ? <p className="hnote"><Icon n="shield" c="s16" />When someone new writes, Quipu checks them for catfish signs here.</p> : null}
    </div></div>
  );
}
