/* Composer: app chip with the platform column, field with the grey AI suggestion (Tab / Use / Next), send later, mic/send. */
import { useEffect, useState } from "react";
import type { KeyboardEvent } from "react";
import { getBackend } from "../core/backend";
import { closePfMenu, openChat, openSheet, toast, togglePfMenu } from "../state/actions";
import { getState } from "../state/store";
import { applySuggestion, cycleSuggestion, pickPf, setDraft } from "../state/chatActions";
import { dismissGuard, guardedSend, sendAnyway, takeSafer, talkItOver, useGuard } from "../state/guardActions";
import type { GuardView } from "../state/guardActions";
import { cx, pfsOf } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import type { Platform } from "../core/types";
import { Icon, PF, PF_KEYS, Pfb } from "./Icons";
import { cancelReply, replyTarget } from "../state/msgActions";
import { KIND_LABEL } from "./format";
import { savedFor, useSaved } from "../state/savedActions";

/** The person's chats on their other linked apps (their contact card), by app. Each app's chat stays its own chat. */
function useLinkedChats(c: ChatView): Partial<Record<Platform, string>> {
  const [linked, setLinked] = useState<Partial<Record<Platform, string>>>({});
  useEffect(() => {
    setLinked({});
    if (c.group || !c.peer) return;
    let live = true;
    getBackend().then(b => b.contact(c.peer!)).then(k => {
      if (!live) return;
      const out: Partial<Record<Platform, string>> = {};
      for (const a of k.accounts) if (a.chat && a.chat !== c.id && a.pf !== c.pf && !out[a.pf]) out[a.pf] = a.chat;
      setLinked(out);
    }, () => { /* no contact card: only this chat's app */ });
    return () => { live = false; };
  }, [c.id, c.peer, c.group, c.pf]);
  return linked;
}

/** Opens the same person's chat on another app and carries the unsent text over. */
function switchChat(to: string, pf: Platform) {
  const draft = getState().draft;
  closePfMenu();
  openChat(to);
  if (draft) setDraft(draft);
  toast(`Now writing on ${PF[pf].name}`);
}

/** A floating column of logo buttons above the app chip. The person's linked apps open their chat there; the rest are dimmed. */
function PlatformColumn({ c, cur }: { c: ChatView; cur: Platform }) {
  const linked = useLinkedChats(c);
  const on = [...pfsOf(c), ...(Object.keys(linked) as Platform[]).filter(p => !pfsOf(c).includes(p))];
  const items = [cur, ...on.filter(p => p !== cur), ...PF_KEYS.filter(p => !on.includes(p))];
  return (
    <>
      <div className="pfscrim" onClick={closePfMenu} />
      <div className="pfcol glass" role="menu" aria-label="Reply on">
        {items.map(p => {
          const has = on.includes(p);
          const to = linked[p];
          const note = p === cur ? `Replying on ${PF[p].name}` : has ? `Switch to ${PF[p].name}` : `${c.name} isn't on ${PF[p].name}`;
          return (
            <button key={p} role="menuitem" className={cx(p === cur && "cur")} title={note} aria-label={note} disabled={!has}
              onClick={!has ? undefined : to ? () => switchChat(to, p) : () => pickPf(c.id, p)}><Pfb pf={p} size={28} /></button>
          );
        })}
      </div>
    </>
  );
}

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
      {s.pfMenu ? <PlatformColumn c={c} cur={cur} /> : null}
      <div className="cbot">
        {guard ? <GuardBar g={guard} /> : s.replyTo ? <ReplyBar c={c} /> : null}
        {saved && !guard ? <button className="savedchip glass" onClick={() => openSheet("saved", c.id)}><Icon n="play" c="s16" />Saved for {c.name} · {saved}</button> : null}
        <div className={cx("field glass", sug && "ghost")}>
          <button className="pfchip" onClick={togglePfMenu} aria-expanded={s.pfMenu} aria-label={`Replying on ${PF[cur].name}. Change app`}><Pfb pf={cur} size={30} /></button>
          <input id="msg" placeholder={sug && sugs ? sugs[0] : `Message on ${PF[cur].name}`} value={s.draft} autoComplete="off" aria-label={label}
            onChange={e => setDraft(e.target.value)} onKeyDown={onKeyDown} />
          {nextSug && sugs ? (
            <button className="usebtn" onClick={() => applySuggestion(nextSug)} aria-label={sug ? "Use suggested reply" : "Next suggested reply"}>
              <span className="desk">Tab</span><span className="phone">{sug ? "Use" : `Next ${sIx + 2 > sugs.length ? 1 : sIx + 2}/${sugs.length}`}</span>
            </button>
          ) : null}
          <button className="ib" onClick={() => openSheet("gif", c.id)} aria-label="GIFs and stickers"><Icon n="gif" /></button>
          <button className="ib" onClick={() => openSheet("sched", c.id)} aria-label="Send later"><Icon n="clock" /></button>
          <button className={cx("mic", s.draft && "has", checking && "checking")} onClick={() => void guardedSend()} disabled={checking}
            aria-busy={checking} aria-label={checking ? "Checking your message" : s.draft ? "Send" : "Record voice"}>
            <Icon n="mic" c="ic-mic" /><Icon n="send" c="ic-send" /></button>
        </div>
      </div>
    </>
  );
}
