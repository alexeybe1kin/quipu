/* Composer: sticker suggestions for what you type, pictures waiting to be sent, and the message box: emoji button, field
   with the grey AI suggestion (Tab / Use / Next), paperclip, camera (phones, while the field is empty), and beside it
   the round button that dictates, records a voice message or sends (MicButton). */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { onKeyboardImage } from "../core/keyboardImage";
import { openSheet } from "../state/actions";
import { applySuggestion, cycleSuggestion, setDraft } from "../state/chatActions";
import { dismissGuard, guardedSend, sendAnyway, takeSafer, talkItOver, useGuard } from "../state/guardActions";
import type { GuardView } from "../state/guardActions";
import { cx } from "../state/selectors";
import { getState, useDraft, useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Icon, PF } from "./Icons";
import { AttachMenu } from "./AttachMenu";
import type { Kind } from "./AttachMenu";
import { AttachSheet } from "./AttachSheet";
import type { AttachHandle } from "./AttachSheet";
import { touch } from "./hooks";
import { MicButton } from "./MicButton";
import { MsgField } from "./MsgField";
import { RecordBar, RecordBin, RecordPanel } from "./RecordPanel";
import { PastedImages } from "./PastedImages";
import { useWaiting } from "./waiting";
import { sendFiles } from "../state/attachActions";
import { Picker } from "./Picker";
import { PickerSheet } from "./PickerSheet";
import { PollForm } from "./PollForm";
import { DraftTranslate } from "./DraftTranslate";
import { StickerHints } from "./StickerHints";
import { cancelReply, replyTarget } from "../state/msgActions";
import { KIND_LABEL, callTitle } from "./format";
import { savedFor, useSaved } from "../state/savedActions";
import { noteTyping, stopLive } from "../state/typing";
import { leaveRec, useRecPhase } from "../state/recorder";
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

const NEAR_END = 40; // px from the thread's end that still count as being there

export function Composer({ c }: { c: ChatView }) {
  const s = useStore();
  const draft = useDraft();
  const cur = c.cur || c.pf;
  const sugs = !c.sugOff && c.suggest ? c.suggest : null;
  const sug = !!sugs && !draft;
  const sIx = sugs ? sugs.indexOf(draft) : -1;
  const nextSug = sugs && sug ? sugs[0] : sugs && sIx >= 0 && sugs.length > 1 ? sugs[(sIx + 1) % sugs.length] : null;
  const guard = useGuard(c.id, draft);
  const saved = savedFor(useSaved(), c.id).length;
  const checking = !!guard?.checking;
  const dict = useDictation();
  const rec = useRecPhase(c.id);
  const wait = useWaiting();
  const { items, setItems, add } = wait;
  const ready = !!draft || items.length > 0;
  useEffect(() => onKeyboardImage(f => { if (document.activeElement?.id === "msg") add([f]); }), [add]);

  /** Pictures first, then the text, as separate messages; a picture that fails comes back above the field. */
  async function submit() {
    if (items.length) {
      const going = items;
      setItems([]);
      const failed = await sendFiles(c, going.map(w => w.file));
      if (failed.length) { setItems(old => [...going.filter(w => failed.includes(w.file)), ...old]); return; }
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
    ro.observe(el, { box: "border-box" }); // its padding is the attach panel's space
    [thread, msgs].forEach(x => ro.observe(x));
    return () => { ro.disconnect(); thread.removeEventListener("scroll", onScroll); };
  }, []);
  const micTap = () => (dict === "rec" ? stopDictation() : ready ? void submit() : void startDictation(c));
  const [pop, setPop] = useState<"attach" | "pick" | "poll" | null>(null); // the panel open above the field
  const closePop = useCallback(() => setPop(null), []);
  const phone = touch();
  const noCam = ready || sug || dict !== "idle"; // the room goes to the text; the panel has a camera too
  const sheet = useRef<AttachHandle>(null), camera = useRef<HTMLInputElement>(null);
  const clip = () => (pop === "attach" && phone ? sheet.current?.dismiss() : setPop(p => (p === "attach" ? null : "attach")));
  /** Phones swap the panel and the keyboard: the field asks for the keyboard, and the panel leaves once it is there. */
  const smile = () => (pop === "pick" && phone ? document.getElementById("msg")?.focus() : setPop(p => (p === "pick" ? null : "pick")));
  const keepKeyboard = (e: MouseEvent) => { if (phone) e.preventDefault(); }; // until the panel is under it
  /** Pictures wait for Send, like pasted ones; documents and audio go out at once. */
  const onFiles = (k: Kind["k"], files: File[]) => (k === "media" || k === "camera" ? add(files) : void sendFiles(c, files));
  useEffect(() => { setPop(null); return () => { stopLive(); leaveRec(c.id); }; }, [c.id]);
  useEffect(() => { if (!draft) stopLive(); }, [draft]);

  const note = dict === "rec" ? "Listening… tap the button when you are done" : dict === "work" ? "Writing it down…" : sug && sugs ? sugs[0] : undefined;
  const label = `Message on ${PF[cur].name}${sug && sugs ? `. Suggested reply: ${sugs[0]}. Press Tab to use it` : ""}`;
  return (
    <>
      {pop === "attach" && phone ? <AttachSheet ref={sheet} c={c} close={closePop} onPoll={() => setPop("poll")} onFiles={onFiles} picked={wait.shots} reading={wait.reading} onShot={wait.toggle} />
        : pop === "attach" ? <AttachMenu c={c} close={closePop} onPoll={() => setPop("poll")} /> : pop === "pick" ? phone ? <PickerSheet c={c} close={closePop} /> : <Picker c={c} close={closePop} />
        : pop === "poll" ? <PollForm c={c} close={closePop} /> : null}
      <div className="cbot" ref={bottom}>
        {guard ? <GuardBar g={guard} /> : s.replyTo ? <ReplyBar c={c} /> : null}
        {saved && !guard ? <button className="savedchip glass" onClick={() => openSheet("saved", c.id)}><Icon n="play" c="s16" />Saved for {c.name} · {saved}</button> : null}
        {!guard ? <DraftTranslate c={c} draft={draft} /> : null}
        {!guard && !pop ? <StickerHints c={c} draft={draft} /> : null}
        <PastedImages items={items} onRemove={w => setItems(old => old.filter(x => x !== w))} />
        {rec === "locked" || rec === "paused" ? <RecordPanel paused={rec === "paused"} /> : <div className="crow">
          {rec === "hold" ? <RecordBar /> : rec === "bin" ? <RecordBin /> : null}
          <div className={cx("field glass", sug && "ghost", rec === "bin" && "binning")}>
            <button className={cx("ib", !phone && pop === "pick" && "on")} onClick={smile} onMouseDown={keepKeyboard} aria-expanded={pop === "pick"} aria-haspopup="dialog"
              aria-label={phone && pop === "pick" ? "Keyboard" : "Emoji, GIFs and stickers"}><Icon n={!phone ? "smile" : pop === "pick" ? "keyboard" : "sticker"} /></button>
            <MsgField value={draft} label={label} note={note} group={!!c.group} pf={cur} onText={t => { setDraft(t); noteTyping(c.id, t); }}
              onSend={() => void submit()} onTab={cycleSuggestion} onImages={add} onBlur={stopLive} />
            {nextSug && sugs ? (
              <button className="usebtn" onClick={() => applySuggestion(nextSug)} aria-label={sug ? "Use suggested reply" : "Next suggested reply"}>
                <span className="desk">Tab</span><span className="phone">{sug ? "Use" : `Next ${sIx + 2 > sugs.length ? 1 : sIx + 2}/${sugs.length}`}</span>
              </button>
            ) : null}
            {dict === "rec" ? <button className="ib" onClick={cancelDictation} aria-label="Cancel dictation"><Icon n="close" /></button> : null}
            <button className={cx("ib", !phone && (pop === "attach" || pop === "poll") && "on")} onClick={clip} onMouseDown={keepKeyboard}
              aria-expanded={pop === "attach"} aria-haspopup={phone ? "dialog" : "menu"} aria-label="Attach"><Icon n="clip" /></button>
            {phone ? (
              <button className={cx("ib cam", noCam && "off")} onClick={() => camera.current?.click()} disabled={noCam} aria-label="Camera"><Icon n="camera" />
                <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={e => { add([...(e.target.files ?? [])]); e.target.value = ""; }} /></button>
            ) : null}
          </div>
          <MicButton c={c} ready={ready} checking={checking} dict={dict} rec={rec} onTap={micTap} onHold={closePop} />
        </div>}
      </div>
    </>
  );
}
