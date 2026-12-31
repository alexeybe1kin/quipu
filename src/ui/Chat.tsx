/* Open chat: thread (Thread.tsx) and system cards, message menu, glass top bar, pinned bar (emergency, peek, streak), composer. */
import { useLayoutEffect, useMemo, useRef } from "react";
import { back, handleEmergency, openSheet, sendSeen, toast } from "../state/actions";
import { ghost, pushy, sayHi, applySuggestion, streakNow } from "../state/chatActions";
import { cx, held, isEm, pfsOf } from "../state/selectors";
import { useHasDraft, useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Avatar } from "./Avatar";
import { Composer } from "./Composer";
import { PfColumn, PfPicker } from "./PfPicker";
import { Icon, PF } from "./Icons";
import { MsgMenu } from "./MsgMenu";
import { LEAVE_MS, useLinger, useThreadGlide } from "./motion";
import { Thread } from "./Thread";
import { dayStart } from "./format";
import { Emo } from "./Emoji";
import { CheckCard } from "./CheckSheet";

function Cards({ c }: { c: ChatView }) {
  if (c.flag === "new") return (
    <div className="sys"><b>New sender, pushy</b>
      <div className="d">Alex wrote 3 times in 40 min on Instagram. Read receipts are held, he can't see you read this.</div>
      <div className="row"><button onClick={() => pushy("reply")}>Reply</button><button onClick={() => pushy("mute")}>Mute 1 day</button>
        <button onClick={() => openSheet("block", "alex")}>Block</button></div></div>
  );
  if (c.flag === "seen") return (
    <div className="sys"><b>He saw you read this 3 h ago</b><div className="d">Tomás knows you read “are you coming on saturday?”</div>
      <div className="row"><button className="w" onClick={() => applySuggestion("Yes! What time?")}>Answer now</button>
        <button onClick={() => ghost("later")}>Remind me at 20:00</button><button onClick={() => ghost("stop")}>Stop</button></div></div>
  );
  if (c.flag === "quiet") return (
    <div className="sys"><b>Sam hasn't answered in 3 days</b><div className="d">You usually talk every few days</div>
      <div className="row"><button className="w" onClick={() => sayHi("sam")}>Say hi</button>
        <button onClick={() => toast("OK, Sam won't show as going quiet")}>Not now</button></div></div>
  );
  return null;
}

function PinBar({ c, kind }: { c: ChatView; kind: "em" | "peek" | "streak" }) {
  if (kind === "em") return (
    <div className="pinb glass"><Avatar c={c} cls="xs" />
      <div className="t"><b>Emergency · rated by AI</b><span>{c.emReason ?? c.msgs[c.msgs.length - 1]?.t}</span></div>
      <button className="pbtn press" onClick={() => handleEmergency(c.id)}>Handled</button></div>
  );
  if (kind === "peek") return (
    <div className="pinb glass"><span className="ln" /><div className="t"><b>Peeking</b><span>{c.name} doesn't know you read this</span></div>
      <button className="pbtn press" onClick={sendSeen}>Send seen</button></div>
  );
  return (
    <div className="pinb glass"><span className="ln" /><div className="t"><b>Streak {c.streak} days</b><span>Send something before 21:00 to keep it</span></div>
      <button className="pbtn press" onClick={streakNow}><Icon n="flame" c="s18" />Send</button></div>
  );
}

export function Chat({ c }: { c: ChatView }) {
  const s = useStore();
  const hasDraft = useHasDraft();
  const thread = useRef<HTMLDivElement>(null);
  const today = dayStart(Date.now()); // the day lines say "Today" and "Yesterday"
  const msgs = useMemo(() => <Thread c={c} />, [c, today]); // redrawn when the chat or the day changes, not for all else
  const multi = !!c.pfs;
  const pinned = useRef<"em" | "peek" | "streak" | null>(null);
  if (s.open === c.id) pinned.current = isEm(c, s) ? "em" : s.peek === c.id ? "peek" : c.streak ? "streak" : null; // closed: as it was, while the chat slides away
  const pin = pinned.current;
  const glide = useThreadGlide();
  const apps = useLinger(s.pfMenu || null, LEAVE_MS);
  const sug = !c.sugOff && !!c.suggest && !hasDraft;
  const cur = c.cur || c.pf;
  const status = c.typing ? "typing…" : c.group ? "Group" : multi ? `on ${pfsOf(c).map(p => PF[p].name).join(" and ")}`
    : held(c, s) ? "read receipts held" : "last seen recently"; // the photo's badge already says which app
  const careful = !c.group && c.trust === "careful" && !c.typing;
  useLayoutEffect(() => {
    const t = thread.current;
    if (!t) return;
    t.scrollTop = t.scrollHeight;
    glide(t, c.msgs);
  }, [c.msgs.length, c.typing, pin, c.flag]);
  return (
    <>
      <div ref={thread} className={cx("thread", pin && "pinned", sug && "sug")} id="thread">
        <div className="msgs">{msgs}<CheckCard c={c} /><Cards c={c} /></div>
      </div>
      <div className="ctop">
        <button className="gc glass back press" onClick={back} aria-label="Back"><Icon n="back" /></button>
        <button className="who glass" onClick={() => openSheet("person", c.id)}><Avatar c={c} cls="sm" pf={cur} />
          <div><div className="nm"><Emo t={c.name} /></div><div className="st">{status}{careful ? <span className="st-care"> · <Icon n="shield" c="s14" />careful</span> : null}</div></div></button>
        <div className="gp glass">
          <PfPicker c={c} />
          <button onClick={() => openSheet("chatmenu", c.id)} aria-label="More"><Icon n="more" /></button>
        </div>
      </div>
      {pin ? <PinBar c={c} kind={pin} /> : null}
      {apps.shown ? <PfColumn c={c} phase={apps.phase} /> : null}
      <Composer c={c} />
      <MsgMenu />
    </>
  );
}
