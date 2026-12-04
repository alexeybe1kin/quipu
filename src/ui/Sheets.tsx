/* Sheet container (scrim, drag down to close on phones) and the modes, person, row and chat-menu sheets. */
import { openContact } from "../state/contactActions";
import { ContactSheet } from "./ContactSheet";
import { useRef } from "react";
import type { PointerEvent as RPointerEvent } from "react";
import { closeSheet, endModes, openChat, openSheet, peek, peekNext, sendSeen, setOffline, setReach, setUntil, toast, toggleSoft } from "../state/actions";
import { archive, hidePerson, markRead, mute, pin, setLabel, setPrio, toggleAi, toggleDndPass, toggleReceipts, toggleSug } from "../state/chatActions";
import { DURS, REACH, REACH_KEYS, chatById, cx, held, pfsOf } from "../state/selectors";
import { useStore } from "../state/store";
import type { AppState, ChatView, SheetState } from "../state/store";
import { Avatar } from "./Avatar";
import { Icon, PF, Pfb } from "./Icons";
import { Radio, SRow, Toggle } from "./SRow";
import { AppsSheet, AttnSheet, BlockSheet, NewSheet, PriosSheet, SortSheet } from "./SheetsMore";
import { SchedSheet } from "./SchedSheet";
import { InfoSheet } from "./InfoSheet";
import { AddToListSheet, ListSheet } from "./ListSheet";
import { EditMeSheet, MeMenuSheet } from "./ProfileSheet";
import { GroupSheet } from "./GroupSheet";
import { GifSheet } from "./GifSheet";
import { AiSheet } from "./AiSheet";
import { ForwardSheet } from "./ForwardSheet";
import { CheckSheet } from "./CheckSheet";

const CLOSE_DRAG = 110;

/** "In Family, Judo" or "Family, Friends..." for the Add to list row. */
function inLists(s: AppState, chat: string): string {
  const names = s.lists.filter(l => l.chats.includes(chat)).map(l => l.name);
  return names.length ? `In ${names.join(", ")}` : "Like Family or Friends, above your chats";
}

function ModesSheet() {
  const { modes } = useStore();
  return (
    <>
      <h3>Modes</h3><p className="sd">Emergencies always come through.</p>
      <div className="sec">Who can reach you</div>
      {REACH_KEYS.map(k => <SRow key={k} icon={REACH[k].icon} t={REACH[k].name} d={REACH[k].desc} onClick={() => setReach(k)} right={<Radio on={modes.reach === k} />} />)}
      {modes.reach !== "all" ? <><div className="sec">For how long</div>
        <div className="chips">{DURS.map(d => <button key={d} className={cx(modes.until === d && "on")} onClick={() => setUntil(d)}>{d}</button>)}</div></> : null}
      <div className="sec">How you appear</div>
      <SRow icon="user" t="Online" d="People see you online and typing" onClick={() => setOffline(false)} right={<Radio on={!modes.offline} />} />
      <SRow icon="cloud" t="Offline" d="Nobody sees you online, typing or reading" onClick={() => setOffline(true)} right={<Radio on={modes.offline} />} />
      <div className="sec">When a mode ends</div>
      <SRow icon="moon" t="Soft landing" d="Nobody sees you come back until you answer. AI lines up what you missed on Home" onClick={toggleSoft} right={<Toggle on={modes.softLanding} />} />
      <SRow icon="siren" t="Emergency log" d="1 emergency got through today" onClick={() => toast("Irina, 08:29, WhatsApp. Rated emergency by AI")} />
      {modes.reach !== "all" || modes.offline
        ? <button className="done" onClick={endModes}>End all modes</button>
        : <button className="done" onClick={closeSheet}>Done</button>}
    </>
  );
}

function PersonSheet({ c }: { c: ChatView }) {
  return (
    <>
      <div className="phead"><Avatar c={c} cls="lg" /><b>{c.name}</b><span>{c.label || "No label"}</span>
        <div className="apps" style={{ marginTop: 6 }}>{pfsOf(c).map(p => <Pfb key={p} pf={p} size={28} />)}</div></div>
      <div className="ptiles">
        <button onClick={() => openChat(c.id)}><Icon n="chats" c="s20" />Message</button>
        <button onClick={() => toast(`Calls open in ${PF[c.pf].name}`)}><Icon n="phone" c="s20" />Call</button>
        <button onClick={() => mute(c.id)}><Icon n="mute" c="s20" />{c.muted ? "Unmute" : "Mute"}</button>
      </div>
      {c.peer ? <SRow icon="user" t="Contact and linked accounts" d="Their other apps, mute per app" onClick={() => openContact(c.peer!)} /> : null}
      <div className="sec">Priority</div>
      <div className="p5">{[1, 2, 3, 4, 5].map(n => <button key={n} className={cx(c.prio === n && "on")} onClick={() => setPrio(c.id, n)}><Icon n="star" c="s14" />{n}</button>)}</div>
      <div className="sec">Label</div>
      <div className="chips">{["Family", "Friends", "Work", ""].map(l =>
        <button key={l || "none"} className={cx((c.label || "") === l && "on")} onClick={() => setLabel(c.id, l)}>{l || "None"}</button>)}</div>
      <div className="sec">With {c.name}</div>
      <SRow icon="checks" t="Send read receipts" d="Off: they never see that you read" onClick={() => toggleReceipts(c.id)} right={<Toggle on={c.receipts !== "hold"} />} />
      <SRow icon="moon" t="Can reach you in Do not disturb" d="Their messages come through when a mode is on" onClick={() => toggleDndPass(c.id)} right={<Toggle on={!!c.dndPass} />} />
      <SRow icon="wand" t="AI can read this chat" d="For suggestions, summaries and emergency checks" onClick={() => toggleAi(c.id)} right={<Toggle on={!c.aiOff} />} />
      {c.streak ? <SRow icon="flame" t="Streak reminder" d={`${c.streak} days. Reminds you between 19:00 and 21:00`} onClick={() => toast("Streak reminder on")} right={<Toggle on />} /> : null}
      {c.group ? null : <SRow icon="shield" t="Catfish check" d="Where their photo appears online, and scam signs in their messages" onClick={() => openSheet("check", c.id)} />}
      <SRow icon="hide" t="Hide from Inbox" d="Messages still arrive, quietly" onClick={() => hidePerson(c.id)} />
      <SRow icon="ban" t={`Block ${c.name}`} d="Hide forever, or block on one app or all" onClick={() => openSheet("block", c.id)} cls="danger" />
    </>
  );
}

function RowSheet({ c }: { c: ChatView }) {
  const s = useStore();
  return (
    <>
      <div className="phead"><Avatar c={c} cls="sm" /><b style={{ fontSize: 18 }}>{c.name}</b></div>
      <SRow icon="eyeoff" t="Peek" d="Read without sending read receipts" onClick={() => peek(c.id)} />
      <SRow icon="checks" t={c.unread ? "Mark as read" : "Mark as unread"} d={c.unread && held(c, s) ? "Only here. They won't see it" : ""} onClick={() => markRead(c.id)} />
      <SRow icon="pin" t={c.pinned ? "Unpin" : "Pin to top"} onClick={() => pin(c.id)} />
      <SRow icon="mute" t={c.muted ? "Unmute" : "Mute"} onClick={() => mute(c.id)} />
      <SRow icon="archive" t={c.archived ? "Unarchive chat" : "Archive chat"} d={c.archived ? "" : "Out of the inbox. Stays archived when new messages come"} onClick={() => archive(c.id)} />
      <SRow icon="chats" t="Add to list" d={inLists(s, c.id)} onClick={() => openSheet("addlist", c.id)} />
      <SRow icon="star" t="Priority" d={`${c.prio || 0} of 5`} onClick={() => openSheet("person", c.id)} />
      <SRow icon="user" t="Open person page" onClick={() => openSheet("person", c.id)} />
    </>
  );
}

function ChatMenuSheet({ c }: { c: ChatView }) {
  const s = useStore();
  const peeking = s.peek === c.id;
  return (
    <>
      <h3>{c.name}</h3>
      <SRow icon="user" t="Person page" d="Priority, label, read receipts, AI" onClick={() => openSheet("person", c.id)} />
      {c.group ? null : <SRow icon="shield" t="Catfish check" d="Search the web for their photo, read their first messages for scam signs" onClick={() => openSheet("check", c.id)} />}
      <SRow icon="clock" t="Send later" d="Schedule a message" onClick={() => openSheet("sched", c.id)} />
      <SRow icon="eyeoff" t={peeking ? "Send seen now" : "Peek next time"} d="Read without read receipts" onClick={peeking ? sendSeen : peekNext} />
      {c.suggest ? <SRow icon="wand" t="AI suggestions" d="A suggested reply in grey inside the message field" onClick={() => toggleSug(c.id)} right={<Toggle on={!c.sugOff} />} /> : null}
      <SRow icon="mute" t={c.muted ? "Unmute" : "Mute"} onClick={() => mute(c.id)} />
      <SRow icon="archive" t={c.archived ? "Unarchive chat" : "Archive chat"} onClick={() => archive(c.id)} />
      <SRow icon="chats" t="Add to list" d={inLists(s, c.id)} onClick={() => openSheet("addlist", c.id)} />
      <SRow icon="ban" t="Block" onClick={() => openSheet("block", c.id)} cls="danger" />
    </>
  );
}

function Body({ sh }: { sh: SheetState }) {
  const s = useStore();
  const c = chatById(s, sh.id);
  switch (sh.k) {
    case "modes": return <ModesSheet />;
    case "sort": return <SortSheet />;
    case "attn": return <AttnSheet />;
    case "apps": return <AppsSheet />;
    case "prios": return <PriosSheet />;
    case "new": return <NewSheet />;
    case "editme": return <EditMeSheet />;
    case "memenu": return <MeMenuSheet />;
    case "group": return <GroupSheet />;
    case "ai": return <AiSheet />;
    case "contact": return sh.id ? <ContactSheet user={sh.id} /> : null;
    case "list": return <ListSheet id={sh.id} chat={sh.msg} />;
    case "fwd": return sh.id && sh.msg ? <ForwardSheet from={sh.id} msgId={sh.msg} /> : null;
  }
  if (!c) return null;
  switch (sh.k) {
    case "person": return <PersonSheet c={c} />;
    case "row": return <RowSheet c={c} />;
    case "chatmenu": return <ChatMenuSheet c={c} />;
    case "sched": return <SchedSheet c={c} />;
    case "block": return <BlockSheet c={c} />;
    case "gif": return <GifSheet c={c} />;
    case "addlist": return <AddToListSheet c={c} />;
    case "info": return sh.msg ? <InfoSheet c={c} msgId={sh.msg} /> : null;
    case "check": return <CheckSheet c={c} />;
  }
  return null;
}

export function Sheets({ wide }: { wide: boolean }) {
  const { sheet } = useStore();
  const el = useRef<HTMLDivElement>(null);
  if (!sheet) return null;

  /* Phone: drag the sheet down by its grabber or title to close it. */
  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    const sh = el.current;
    if (wide || !sh || !(e.target as HTMLElement).closest(".grab, h3, .phead")) return;
    const y0 = e.clientY;
    let dy = 0;
    const move = (ev: PointerEvent) => {
      dy = Math.max(0, ev.clientY - y0);
      sh.style.transition = "none"; sh.style.animation = "none"; sh.style.transform = `translateY(${dy}px)`;
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      sh.style.transition = "transform .45s var(--spring)";
      if (dy > CLOSE_DRAG) { sh.style.transform = "translateY(110%)"; window.setTimeout(closeSheet, 260); }
      else sh.style.transform = "";
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  }

  const key = sheet.k + (sheet.id || "");
  return (
    <>
      <div key={"scrim" + key} className="scrim" onClick={closeSheet} />
      <div key={key} ref={el} className="sheet glass" role="dialog" aria-modal="true" onPointerDown={onPointerDown}>
        <div className="grab" /><Body sh={sheet} />
      </div>
    </>
  );
}
