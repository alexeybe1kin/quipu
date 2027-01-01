/* Composer: sticker suggestions for what you type, attach and picker buttons, field with the grey AI suggestion (Tab / Use / Next), send later, mic/send. */
import { useCallback, useEffect, useState } from "react";
import type { KeyboardEvent } from "react";
import { openSheet } from "../state/actions";
import { applySuggestion, cycleSuggestion, setDraft } from "../state/chatActions";
import { dismissGuard, guardedSend, sendAnyway, takeSafer, talkItOver, useGuard } from "../state/guardActions";
import type { GuardView } from "../state/guardActions";
import { cx } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Icon, PF } from "./Icons";
import { AttachMenu } from "./AttachMenu";
import { Picker } from "./Picker";
import { PollForm } from "./PollForm";
import { DraftTranslate } from "./DraftTranslate";
import { StickerHints } from "./StickerHints";
import { cancelReply, replyTarget } from "../state/msgActions";
import { KIND_LABEL, callTitle } from "./format";
import { savedFor, useSaved } from "../state/savedActions";
import { noteTyping, stopLive } from "../state/typing";
import { cancelDictation, startDictation, stopDictation, useDictation } from "../state/dictate";

/** "Replying to …" above the field, with cancel. */
function ReplyBar({ c }: { c: ChatView }) {
  const r = replyTarget();
  if (!r) return null;
  const who = r.me ? "You" : r.who || c.name;
  const line = r.deleted ? "This message was deleted" : r.call ? callTitle(r) : r.t || (r.media ? KIND_LABEL[r.media.kind] : "");
  return (
    <div className="rbar glass">
      <Icon n="reply" c="s20" />
      <div className="rb-t"><b>Reply to {who}</b><span dir="auto">{line}</span></div>
      <button className="ib" onClick={cancelReply} aria-label="Cancel reply"><Icon n="close" c="s20" /></button>
    </div>
  );
}

/** The send check's answer for a "Be careful" chat: held back (with a safer version and Talk it over) or not checked. */
function GuardBar({ g }: { g: GuardView }) {
  if (g.checking) return null;
  return (
    <div className="rbar gbar glass" role="status">
      <Icon n="shield" c="s20" />
      <div className="gb-body">
        <div className="rb-t"><b>{g.hold ? "Held back" : g.error}</b>{g.hold ? <span className="gb-why">{g.hold.why}</span> : null}</div>
        <div className="gb-acts">
          {g.hold?.safer ? <button className="mini" onClick={takeSafer}>Use safer version</button> : null}
          {g.hold ? <button className="mini" onClick={talkItOver}>Talk it over</button> : null}
          <button className="mini" onClick={sendAnyway}>Send anyway</button>
        </div>
      </div>
      <button className="ib" onClick={dismissGuard} aria-label={g.hold ? "Dismiss" : "Cancel"}><Icon n="close" c="s20" /></button>
    </div>
  );
}

export function Composer({ c }: { c: ChatView }) {
  const s = useStore();
  const cur = c.cur || c.pf;
  const sugs = !c.sugOff && c.suggest ? c.suggest : null;
  const sug = !!sugs && !s.draft;
  const sIx = sugs ? sugs.indexOf(s.draft) : -1;
  const nextSug = sugs && sug ? sugs[0] : sugs && sIx >= 0 && sugs.length > 1 ? sugs[(sIx + 1) % sugs.length] : null;
  const guard = useGuard(c.id, s.draft);
  const saved = savedFor(useSaved(), c.id).length;
  const checking = !!guard?.checking;
  const dict = useDictation();
  const micTap = () => (dict === "rec" ? stopDictation() : s.draft ? void guardedSend() : void startDictation(c));
  const [pop, setPop] = useState<"attach" | "pick" | "poll" | null>(null); // the panel open above the field
  const closePop = useCallback(() => setPop(null), []);
  useEffect(() => { setPop(null); return stopLive; }, [c.id]);
  useEffect(() => { if (!s.draft) stopLive(); }, [s.draft]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") { void guardedSend(); return; }
    if (e.key === "Tab" && cycleSuggestion()) {
      e.preventDefault();
      const el = e.currentTarget;
      window.setTimeout(() => el.setSelectionRange(el.value.length, el.value.length), 0);
    }
  }

  const label = `Message on ${PF[cur].name}${sug && sugs ? `. Suggested reply: ${sugs[0]}. Press Tab to use it` : ""}`;
  return (
    <>
      {pop === "attach" ? <AttachMenu c={c} close={closePop} onPoll={() => setPop("poll")} /> : pop === "pick" ? <Picker c={c} close={closePop} />
        : pop === "poll" ? <PollForm c={c} close={closePop} /> : null}
      <div className="cbot">
        {guard ? <GuardBar g={guard} /> : s.replyTo ? <ReplyBar c={c} /> : null}
        {saved && !guard ? <button className="savedchip glass" onClick={() => openSheet("saved", c.id)}><Icon n="play" c="s16" />Saved for {c.name} · {saved}</button> : null}
        {!guard ? <DraftTranslate c={c} draft={s.draft} /> : null}
        {!guard && !pop ? <StickerHints c={c} draft={s.draft} /> : null}
        <div className={cx("field glass", sug && "ghost")}>
          <button className={cx("ib", (pop === "attach" || pop === "poll") && "on")} onClick={() => setPop(p => (p === "attach" ? null : "attach"))}
            aria-expanded={pop === "attach"} aria-haspopup="menu" aria-label="Attach"><Icon n="clip" /></button>
          <button className={cx("ib", pop === "pick" && "on")} onClick={() => setPop(p => (p === "pick" ? null : "pick"))}
            aria-expanded={pop === "pick"} aria-haspopup="dialog" aria-label="Emoji, GIFs and stickers"><Icon n="smile" /></button>
          <input id="msg" placeholder={dict === "rec" ? "Listening… tap the button when you are done" : dict === "work" ? "Writing it down…" : sug && sugs ? sugs[0] : `Message on ${PF[cur].name}`} value={s.draft} autoComplete="off" aria-label={label}
            onChange={e => { setDraft(e.target.value); noteTyping(c.id, e.target.value); }} onKeyDown={onKeyDown} onBlur={stopLive} />
          {nextSug && sugs ? (
            <button className="usebtn" onClick={() => applySuggestion(nextSug)} aria-label={sug ? "Use suggested reply" : "Next suggested reply"}>
              <span className="desk">Tab</span><span className="phone">{sug ? "Use" : `Next ${sIx + 2 > sugs.length ? 1 : sIx + 2}/${sugs.length}`}</span>
            </button>
          ) : null}
          {dict === "rec" ? <button className="ib" onClick={cancelDictation} aria-label="Cancel dictation"><Icon n="close" /></button>
            : <button className="ib" onClick={() => openSheet("sched", c.id)} aria-label="Send later"><Icon n="clock" /></button>}
          <button className={cx("mic", s.draft && dict !== "rec" && "has", checking && "checking", dict === "rec" && "rec", dict === "work" && "work")} onClick={micTap} disabled={checking || dict === "work"}
            aria-busy={checking || dict === "work"} aria-label={checking ? "Checking your message" : dict === "rec" ? "Finish dictation" : dict === "work" ? "Writing it down" : s.draft ? "Send" : "Dictate"}>
            <Icon n="mic" c="ic-mic" /><Icon n="send" c="ic-send" /></button>
        </div>
      </div>
    </>
  );
}
