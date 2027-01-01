/* Sheet container (scrim, drag down to close on phones) and the modes, person, row and chat-menu sheets. */
import { TypingSheet } from "./TypingSheet";
import { SaveForSheet, SavedListSheet } from "./SavedSheets";
import { openContact, openPhoto, useContact } from "../state/contactActions";
import { TrustPicker } from "./TrustPicker";
import { AboutEditor } from "./AboutEditor";
import { TagEditor } from "./TagEditor";
import { PersonPhotos } from "./PersonPhotos";
import { findTag } from "../state/tagActions";
import { ContactSheet } from "./ContactSheet";
import { useLayoutEffect, useRef } from "react";
import type { PointerEvent as RPointerEvent } from "react";
import { closeSheet, endModes, openChat, openPage, openSheet, peek, peekNext, sendSeen, setOffline, setReach, setUntil, toggleSoft } from "../state/actions";
import { archive, hidePerson, markRead, mute, pin, setPrio, toggleAi, toggleDndPass, toggleReceipts, toggleSug } from "../state/chatActions";
import { DURS, REACH, REACH_KEYS, chatById, cx, held, noReceipts, pfsOf } from "../state/selectors";
import { streakStatus, useStreak } from "../state/streakActions";
import { useStore } from "../state/store";
import type { AppState, ChatView, SheetState } from "../state/store";
import { toCss } from "../state/uiSize";
import { Avatar } from "./Avatar";
import { Icon, Pfb } from "./Icons";
import { Radio, SRow, Toggle } from "./SRow";
import { AppsSheet, AttnSheet, BlockSheet, NewSheet, PriosSheet, SortSheet } from "./SheetsMore";
import { SchedSheet } from "./SchedSheet";
import { InfoSheet } from "./InfoSheet";
import { AddToListSheet, ListSheet } from "./ListSheet";
import { EditMeSheet, MeMenuSheet } from "./ProfileSheet";
import { GroupSheet } from "./GroupSheet";
import { AiSheet } from "./AiSheet";
import { ForwardSheet } from "./ForwardSheet";
import { LookupSheet } from "./LookupSheet";
import { CheckSheet } from "./CheckSheet";
import { LEAVE_MS, play, useLinger } from "./motion";
import { AddAppSheet } from "./AddAppSheet";
import type { Platform } from "../core/types";

const CLOSE_DRAG = 110;
/** Sheets that are a list of people to pick from: full screen on phones. */
const PICK = new Set<SheetState["k"]>(["new", "group", "list", "fwd", "savefor"]);

/** "In Family, Judo" or "Family, Friends..." for the Add to list row. */
function inLists(s: AppState, chat: string): string {
  const names = s.lists.filter(l => l.chats.includes(chat)).map(l => l.name);
  return names.length ? `In ${names.join(", ")}` : "Like Family or Friends, above your chats";
}

export function ModesSheet() {
  const { modes } = useStore();
  return (
    <>
      <h3>Modes</h3><p className="sd">Emergencies always come through.</p>
      <div className="sec">Who can reach you</div>
      {REACH_KEYS.map(k => <SRow key={k} icon={REACH[k].icon} t={REACH[k].name} d={REACH[k].desc} onClick={() => setReach(k)} right={<Radio on={modes.reach === k} />} />)}
      {modes.reach !== "all" ? <><div className="sec">For how long</div>
        <div className="chips">{DURS.map(d => <button key={d} className={cx(modes.until === d && "on")} onClick={() => setUntil(d)}>{d}</button>)}</div></> : null}
      <div className="sec">How you appear</div>
      <SRow icon="user" t="Online" d="People see you online, and typing while you write" onClick={() => setOffline(false)} right={<Radio on={!modes.offline} />} />
      <SRow icon="cloud" t="Offline" d="Nobody sees you online, typing or reading" onClick={() => setOffline(true)} right={<Radio on={modes.offline} />} />
      <div className="sec">When a mode ends</div>
      <SRow icon="moon" t="Soft landing" d="Nobody sees you come back until you answer. AI lines up what you missed on Home" onClick={toggleSoft} right={<Toggle on={modes.softLanding} />} />
      {modes.reach !== "all" || modes.offline
        ? <button className="done" onClick={endModes}>End all modes</button>
        : <button className="done" onClick={closeSheet}>Done</button>}
    </>
  );
}

/** TikTok one-to-one chats: the auto streak's state here, opening its page in Settings. */
function StreakRow({ c }: { c: ChatView }) {
  const st = useStreak()?.chats.find(x => x.chat === c.id);
  const days = c.streak ? `${c.streak} days. ` : "";
  return <SRow icon="flame" t="Auto streak" d={`${days}${st ? streakStatus(st) : "One message a day when you haven't written"}`}
    onClick={() => openPage("streakChat", c.id)} right={st ? <Toggle on={st.on} /> : undefined} />;
}

function PersonSheet({ c }: { c: ChatView }) {
  const [k, setK] = useContact(c.group ? undefined : c.peer);
  const tags = useStore().chatTags[c.id] ?? [];
  return (
    <>
      <div className="phead">{c.photo
        ? <button className="ph-photo" onClick={() => openPhoto(k?.photoFull, c.photo)} aria-label={`See ${c.name}'s photo`}><Avatar c={c} cls="lg" /></button>
        : <Avatar c={c} cls="lg" />}<b>{c.name}</b>{tags.length ? <span className="htags">{tags.map(t => <button key={t} onClick={() => findTag(t)} aria-label={`Show everyone with #${t}`}>#{t}</button>)}</span> : null}
        <div className="apps" style={{ marginTop: 6 }}>{pfsOf(c).map(p => <Pfb key={p} pf={p} size={28} />)}</div></div>
      <div className="ptiles">
        <button onClick={() => openChat(c.id)}><Icon n="chats" c="s20" />Message</button>
        <button onClick={() => mute(c.id)}><Icon n="mute" c="s20" />{c.muted ? "Unmute" : "Mute"}</button>
      </div>
      {c.peer ? <SRow icon="user" t="Contact and linked accounts" d="Their other apps, mute per app" onClick={() => openContact(c.peer!)} /> : null}
      <div className="sec">Hashtags</div>
      <TagEditor c={c} />
      {c.peer && k ? <PersonPhotos user={c.peer} k={k} onChange={setK} /> : null}
      <div className="sec">About this chat</div>
      <AboutEditor c={c} />
      <div className="sec">Priority</div>
      <div className="p5">{[1, 2, 3, 4, 5].map(n => <button key={n} className={cx(c.prio === n && "on")} onClick={() => setPrio(c.id, n)}><Icon n="star" c="s14" />{n}</button>)}</div>
      {c.group ? null : <><div className="sec">Trust</div><TrustPicker c={c} /></>}
      <div className="sec">With {c.name}</div>
      <SRow icon="checks" t="Send read receipts" d="Off: they never see that you read" onClick={() => toggleReceipts(c.id)} right={<Toggle on={!noReceipts(c)} />} />
      <SRow icon="moon" t="Can reach you in Do not disturb" d="Their messages come through when a mode is on" onClick={() => toggleDndPass(c.id)} right={<Toggle on={!!c.dndPass} />} />
      <SRow icon="wand" t="AI can read this chat" d="For suggestions, summaries and emergency checks" onClick={() => toggleAi(c.id)} right={<Toggle on={!c.aiOff} />} />
      {c.pf === "tt" && !c.group ? <StreakRow c={c} /> : null}
      {c.group ? null : <SRow icon="shield" t="Scam check" d="Scam signs in their messages and profile, and where their photo appears online" onClick={() => openSheet("check", c.id)} />}
      {c.group ? null : <SRow icon="search" t="Look up" d="Public accounts under the same user name, to link to this contact" onClick={() => openSheet("lookup", c.id)} />}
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
      <SRow icon="hash" t="Hashtags" d={s.chatTags[c.id]?.map(t => `#${t}`).join(" ") || "Find people by them in Search"} onClick={() => openSheet("person", c.id)} />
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
      <SRow icon="user" t="Person page" d="Hashtags, photos, what it's about, priority, AI" onClick={() => openSheet("person", c.id)} />
      {c.group ? null : <SRow icon="shield" t="Scam check" d="Reads their messages and profile for scam signs, searches the web for their photo" onClick={() => openSheet("check", c.id)} />}
      <SRow icon="clock" t="Send later" d="Schedule a message, with typing shown first if you like" onClick={() => openSheet("sched", c.id)} />
      <SRow icon="pencil" t="Show typing" d="They see “typing…” for a while. No message is sent" onClick={() => openSheet("typing", c.id)} />
      <SRow icon="eyeoff" t={peeking ? "Send seen now" : "Peek next time"} d="Read without read receipts" onClick={peeking ? sendSeen : peekNext} />
      {c.suggest ? <SRow icon="wand" t="AI suggestions" d="A suggested reply in grey inside the message field" onClick={() => toggleSug(c.id)} right={<Toggle on={!c.sugOff} />} /> : null}
      <SRow icon="mute" t={c.muted ? "Unmute" : "Mute"} onClick={() => mute(c.id)} />
      <SRow icon="archive" t={c.archived ? "Unarchive chat" : "Archive chat"} onClick={() => archive(c.id)} />
      <SRow icon="chats" t="Add to list" d={inLists(s, c.id)} onClick={() => openSheet("addlist", c.id)} />
      <SRow icon="ban" t="Block" onClick={() => openSheet("block", c.id)} cls="danger" />
    </>
  );
}

function Body({ sh, leaving }: { sh: SheetState; leaving: boolean }) {
  const s = useStore();
  const now = chatById(s, sh.id), kept = useRef(now);
  if (now) kept.current = now;
  const c = now ?? (leaving ? kept.current : undefined); // a chat blocked or hidden from its own sheet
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
    case "savefor": return sh.msg ? <SaveForSheet url={sh.msg} /> : null;
    case "fwd": return sh.id && sh.msg ? <ForwardSheet from={sh.id} msgId={sh.msg} /> : null;
  }
  if (!c) return null;
  switch (sh.k) {
    case "person": return <PersonSheet c={c} />;
    case "row": return <RowSheet c={c} />;
    case "chatmenu": return <ChatMenuSheet c={c} />;
    case "sched": return <SchedSheet c={c} />;
    case "typing": return <TypingSheet c={c} />;
    case "block": return <BlockSheet c={c} />;
    case "addlist": return <AddToListSheet c={c} />;
    case "info": return sh.msg ? <InfoSheet c={c} msgId={sh.msg} /> : null;
    case "check": return <CheckSheet c={c} />;
    case "lookup": return <LookupSheet c={c} />;
    case "addapp": return sh.msg ? <AddAppSheet c={c} pf={sh.msg as Platform} /> : null;
    case "saved": return <SavedListSheet c={c} />;
  }
  return null;
}

export function Sheets({ wide }: { wide: boolean }) {
  const { shown: sheet, phase } = useLinger(useStore().sheet, LEAVE_MS);
  const el = useRef<HTMLDivElement>(null);
  /* Leaves from wherever it is, also from under the finger that dragged it. */
  useLayoutEffect(() => {
    const sh = el.current;
    if (phase !== "out" || !sh) return;
    const a = play(sh, wide ? { opacity: 0, transform: "translate(-50%,-50%) scale(.97)" } : { transform: "translateY(calc(100% + 40px))" }, LEAVE_MS, { fill: "forwards" });
    return () => { a?.cancel(); sh.style.transform = sh.style.transition = sh.style.animation = ""; };
  }, [phase, wide]);
  if (!sheet) return null;

  /* Phone: drag the sheet down by its grabber or title to close it. */
  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    const sh = el.current;
    if (wide || !sh || !(e.target as HTMLElement).closest(".grab, h3, .phead")) return;
    const y0 = e.clientY;
    let dy = 0;
    const move = (ev: PointerEvent) => {
      dy = Math.max(0, ev.clientY - y0);
      sh.style.transition = "none"; sh.style.animation = "none"; sh.style.transform = `translateY(${toCss(dy)}px)`;
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      if (dy > CLOSE_DRAG) { closeSheet(); return; }
      sh.style.transition = "transform .45s var(--spring)";
      sh.style.transform = "";
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  }

  const key = sheet.k + (sheet.id || "");
  return (
    <>
      <div className={cx("scrim", phase)} onClick={closeSheet} />
      <div ref={el} inert={phase === "out"} className={cx("sheet glass", PICK.has(sheet.k) && "pick")} role="dialog" aria-modal="true" onPointerDown={onPointerDown}>
        <div key={key} className="sheet-in"><div className="grab" /><Body sh={sheet} leaving={phase === "out"} /></div>
      </div>
    </>
  );
}
