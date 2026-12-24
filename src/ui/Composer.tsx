/* Composer: sticker suggestions for what you type, images pasted into the field, attach and picker buttons, field with the grey AI suggestion (Tab / Use / Next), mic/send. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { onKeyboardImage } from "../core/keyboardImage";
import { openSheet } from "../state/actions";
import { applySuggestion, cycleSuggestion, setDraft } from "../state/chatActions";
import { dismissGuard, guardedSend, sendAnyway, takeSafer, talkItOver, useGuard } from "../state/guardActions";
import type { GuardView } from "../state/guardActions";
import { cx } from "../state/selectors";
import { getState, useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Icon, PF } from "./Icons";
import { AttachMenu } from "./AttachMenu";
import { MsgField } from "./MsgField";
import { PastedImages } from "./PastedImages";
import { sendFiles } from "../state/attachActions";
import { Picker } from "./Picker";
import { PollForm } from "./PollForm";
import { DraftTranslate } from "./DraftTranslate";
import { StickerHints } from "./StickerHints";
import { cancelReply, replyTarget } from "../state/msgActions";
import { KIND_LABEL } from "./format";
import { savedFor, useSaved } from "../state/savedActions";
import { noteTyping, stopLive } from "../state/typing";
import { cancelDictation, startDictation, stopDictation, useDictation } from "../state/dictate";

/** "Replying to …" above the field, with cancel. */
function ReplyBar({ c }: { c: ChatView }) {
  const r = replyTarget();
  if (!r) return null;
  const who = r.me ? "You" : r.who || c.name;
  const line = r.deleted ? "This message was deleted" : r.t || (r.media ? KIND_LABEL[r.media.kind] : "");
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

const NEAR_END = 40; // px from the thread's end that still count as being there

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
  const [images, setImages] = useState<File[]>([]); // pasted, not sent yet
  const ready = !!s.draft || images.length > 0;
  const addImages = useCallback((files: File[]) => setImages(old => [...old, ...files]), []);
  useEffect(() => onKeyboardImage(f => { if (document.activeElement?.id === "msg") addImages([f]); }), [addImages]);

  /** Images first, then the text, as two messages; an image that fails comes back above the field. */
  async function submit() {
    if (images.length) {
      const going = images;
      setImages([]);
      const failed = await sendFiles(c, going);
      if (failed.length) { setImages(old => [...failed, ...old]); return; }
    }
    if (getState().open === c.id && getState().draft) void guardedSend();
  }

  /* The thread ends above whatever is down here (more lines, a reply, images). While the owner is at its end it stays
     there as this, the messages (a photo that loads) or the window (the keyboard) change size. */
  const bottom = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bottom.current, pane = el?.parentElement, thread = pane?.querySelector<HTMLElement>(".thread"), msgs = thread?.firstElementChild;
    if (!el || !pane || !thread || !msgs) return;
    let atEnd = true, was = 0;
    const onScroll = () => { // only scrolling up leaves the end; messages that grew below do not
      const near = thread.scrollHeight - thread.scrollTop - thread.clientHeight < NEAR_END;
      atEnd = near || (atEnd && thread.scrollTop >= was);
      was = thread.scrollTop;
    };
    const ro = new ResizeObserver(() => {
      pane.style.setProperty("--cbot", `${el.offsetHeight}px`);
      if (atEnd) thread.scrollTop = thread.scrollHeight;
    });
    thread.addEventListener("scroll", onScroll, { passive: true });
    [el, thread, msgs].forEach(x => ro.observe(x));
    return () => { ro.disconnect(); thread.removeEventListener("scroll", onScroll); };
  }, []);
  const micTap = () => (dict === "rec" ? stopDictation() : ready ? void submit() : void startDictation(c));
  const [pop, setPop] = useState<"attach" | "pick" | "poll" | null>(null); // the panel open above the field
  const closePop = useCallback(() => setPop(null), []);
  useEffect(() => { setPop(null); return stopLive; }, [c.id]);
  useEffect(() => { if (!s.draft) stopLive(); }, [s.draft]);

  const note = dict === "rec" ? "Listening… tap the button when you are done" : dict === "work" ? "Writing it down…" : sug && sugs ? sugs[0] : undefined;
  const label = `Message on ${PF[cur].name}${sug && sugs ? `. Suggested reply: ${sugs[0]}. Press Tab to use it` : ""}`;
  return (
    <>
      {pop === "attach" ? <AttachMenu c={c} close={closePop} onPoll={() => setPop("poll")} /> : pop === "pick" ? <Picker c={c} close={closePop} />
        : pop === "poll" ? <PollForm c={c} close={closePop} /> : null}
      <div className="cbot" ref={bottom}>
        {guard ? <GuardBar g={guard} /> : s.replyTo ? <ReplyBar c={c} /> : null}
        {saved && !guard ? <button className="savedchip glass" onClick={() => openSheet("saved", c.id)}><Icon n="play" c="s16" />Saved for {c.name} · {saved}</button> : null}
        {!guard ? <DraftTranslate c={c} draft={s.draft} /> : null}
        {!guard && !pop ? <StickerHints c={c} draft={s.draft} /> : null}
        <PastedImages files={images} onRemove={f => setImages(old => old.filter(x => x !== f))} />
        <div className={cx("field glass", sug && "ghost")}>
          <button className={cx("ib", (pop === "attach" || pop === "poll") && "on")} onClick={() => setPop(p => (p === "attach" ? null : "attach"))}
            aria-expanded={pop === "attach"} aria-haspopup="menu" aria-label="Attach"><Icon n="clip" /></button>
          <button className={cx("ib", pop === "pick" && "on")} onClick={() => setPop(p => (p === "pick" ? null : "pick"))}
            aria-expanded={pop === "pick"} aria-haspopup="dialog" aria-label="Emoji, GIFs and stickers"><Icon n="smile" /></button>
          <MsgField value={s.draft} label={label} note={note} group={!!c.group} pf={cur} onText={t => { setDraft(t); noteTyping(c.id, t); }}
            onSend={() => void submit()} onTab={cycleSuggestion} onImages={addImages} onBlur={stopLive} />
          {nextSug && sugs ? (
            <button className="usebtn" onClick={() => applySuggestion(nextSug)} aria-label={sug ? "Use suggested reply" : "Next suggested reply"}>
              <span className="desk">Tab</span><span className="phone">{sug ? "Use" : `Next ${sIx + 2 > sugs.length ? 1 : sIx + 2}/${sugs.length}`}</span>
            </button>
          ) : null}
          {dict === "rec" ? <button className="ib" onClick={cancelDictation} aria-label="Cancel dictation"><Icon n="close" /></button> : null}
          <button className={cx("mic", ready && dict !== "rec" && "has", checking && "checking", dict === "rec" && "rec", dict === "work" && "work")} onClick={micTap} disabled={checking || dict === "work"}
            aria-busy={checking || dict === "work"} aria-label={checking ? "Checking your message" : dict === "rec" ? "Finish dictation" : dict === "work" ? "Writing it down" : ready ? "Send" : "Dictate"}>
            <Icon n="mic" c="ic-mic" /><Icon n="send" c="ic-send" /></button>
        </div>
      </div>
    </>
  );
}
