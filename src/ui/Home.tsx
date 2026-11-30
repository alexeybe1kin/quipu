/* Home: what needs you on top, then Ask AI filling the rest (phone tab, or the right pane on wide screens). */
import { useState } from "react";
import type { ReactNode } from "react";
import { openChat, openSheet, toast } from "../state/actions";
import { askAi } from "../state/aiActions";
import { AskAI } from "./AskAI";
import { sayHi } from "../state/chatActions";
import { REACH, chatById, isEm, last, linkedBridges } from "../state/selectors";
import { useStore } from "../state/store";
import { Avatar } from "./Avatar";
import { ModePill } from "./Banners";
import { Icon } from "./Icons";
import { LiveCapsule } from "./LiveCapsule";
import { previewLine } from "./format";

function Row({ id, a, b, btn, act }: { id: string; a: ReactNode; b: ReactNode; btn?: string; act?: () => void }) {
  const c = chatById(useStore(), id);
  if (!c) return null;
  return (
    <div className="hr"><Avatar c={c} cls="xs" />
      <button className="hr-t" onClick={() => openChat(id)}><span className="a">{a}</span><span className="b">{b}</span></button>
      {btn ? <button className="mini" onClick={act || (() => openChat(id))}>{btn}</button> : null}
    </div>
  );
}

export function Home({ inPane }: { inPane: boolean }) {
  const s = useStore();
  const [emOpen, setEmOpen] = useState(true);
  const needs = s.chats.filter(c => c.suggest && !c.sugOff);
  const em = s.chats.find(c => isEm(c, s));
  const parts = [em ? "1 emergency" : "", needs.length ? `${needs.length} ${needs.length === 1 ? "person" : "people"} waiting` : ""].filter(Boolean);
  const title = parts.length ? parts.join(" and ") : "Nothing needs you";
  const linked = linkedBridges(s);
  const apps = linked.length ? `${linked.filter(x => x.up).length} of ${linked.length} apps` : "No apps connected";
  const has = (...ids: string[]) => ids.some(id => chatById(s, id));
  const modes = () => openSheet("modes");
  return (
    <div className="home"><div className="home-top"><div className="home-pad">
      {inPane ? <h1 className="htitle">{title}</h1> : <><header className="lt"><h1>Home</h1><ModePill /></header><p className="htitle sm">{title}</p></>}
      <p className="hstat"><button onClick={modes}>{s.modes.reach === "all" ? "Everyone can reach you" : REACH[s.modes.reach].name}</button>
        {" · "}<button onClick={modes}>{s.modes.offline ? "Offline" : "Online"}</button>
        {" · "}<button onClick={() => openSheet("apps")}>{apps}</button> · Digest 21:00</p>
      {em ? <LiveCapsule open={emOpen} onToggle={() => setEmOpen(!emOpen)} />
        : s.handled ? <p className="hnote">Irina's emergency marked handled</p> : null}
      <div className="aichips">
        <button className="glass press" onClick={() => void askAi("Catch me up on today")}><Icon n="wand" c="s16" />Catch me up</button>
        <button className="glass press" onClick={() => toast("Drafts are in Maya's and Priya's chats. Nothing is sent until you press Send")}>
          <Icon n="send" c="s16" />Draft replies</button>
        <button className="glass press" onClick={() => openSheet("attn")}><Icon n="quiet" c="s16" />Going quiet</button>
      </div>
      <h4 className="hh">Needs you</h4>
      {needs.length ? needs.map(c => <Row key={c.id} id={c.id} a={<><b>{c.name}</b> {previewLine(last(c))}</>} b={`Suggested: ${c.suggest?.[0]}`} btn="Reply" />)
        : <p className="hnote">Nobody right now</p>}
      {has("tomas", "sam", "alex") ? <h4 className="hh">Waiting and going quiet</h4> : null}
      <Row id="tomas" a={<><b>Tomás</b> saw you read it 3 h ago</>} b="“are you coming on saturday?”" btn="Answer" />
      <Row id="sam" a={<><b>Sam</b> hasn't answered in 3 days</>} b="You checked in on Wednesday" btn="Say hi" act={() => sayHi("sam")} />
      <Row id="alex" a={<><b>Alex</b> is new, 3 messages in 40 min</>} b="Read receipts held" btn="Review" />
      {has("lena", "jonas") ? <h4 className="hh">Today</h4> : null}
      <Row id="lena" a={<>Streak with <b>Lena</b>, 23 days</>} b="Send something between 19:00 and 21:00" />
      <Row id="jonas" a={<>To <b>Jonas</b> at 09:00</>} b="“checked it, looks good”" />
    </div></div><AskAI /></div>
  );
}
