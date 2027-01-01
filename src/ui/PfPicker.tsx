/* The app picker in the chat's top bar: which app the reply goes through. The person's linked apps open their chat
   there (the unsent text comes along). Apps they are not on are dimmed with a plus: tapping one adds them there. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import { closePfMenu, openChat, openSheet, toast, togglePfMenu } from "../state/actions";
import { pickPf, setDraft } from "../state/chatActions";
import { cx, pfsOf } from "../state/selectors";
import { getState, useStore } from "../state/store";
import type { ChatView } from "../state/store";
import type { Platform } from "../core/types";
import { Icon, PF, PF_KEYS, Pfb } from "./Icons";
import type { Phase } from "./motion";

type Linked = Partial<Record<Platform, string>>;

/** The person's chats on their other linked apps (their contact card), by app; null while loading. Each app's chat stays its own chat. */
function useLinkedChats(c: ChatView): Linked | null {
  const [linked, setLinked] = useState<Linked | null>(null);
  useEffect(() => {
    setLinked(null);
    if (c.group || !c.peer) return;
    let live = true;
    getBackend().then(b => b.contact(c.peer!)).then(k => {
      if (!live) return;
      const out: Linked = {};
      for (const a of k.accounts) if (a.chat && a.chat !== c.id && a.pf !== c.pf && !out[a.pf]) out[a.pf] = a.chat;
      setLinked(out);
    }, () => { if (live) setLinked({}); /* no contact card: only this chat's app */ });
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

/** The column of app logos under the button: this chat's app first, then the person's other apps, then the rest.
    It sits beside the top bar, not inside it, so it covers the pinned bar and its scrim covers the whole chat. */
export function PfColumn({ c, phase }: { c: ChatView; phase: Phase }) {
  const cur = c.cur || c.pf;
  const loaded = useLinkedChats(c);
  const linked = loaded ?? {};
  const canAdd = !!loaded; // a person (not a group) whose other apps are known
  const add = (p: Platform) => { closePfMenu(); openSheet("addapp", c.id, p); };
  const on = [...pfsOf(c), ...(Object.keys(linked) as Platform[]).filter(p => !pfsOf(c).includes(p))];
  const items = [cur, ...on.filter(p => p !== cur), ...PF_KEYS.filter(p => !on.includes(p))];
  return (
    <>
      <div className={cx("pfscrim", phase)} onClick={closePfMenu} />
      <div className={cx("pfcol glass", phase)} inert={phase === "out"} role="menu" aria-label="Reply on">
        {items.map(p => {
          const has = on.includes(p);
          const to = linked[p];
          const note = p === cur ? `Replying on ${PF[p].name}` : has ? `Switch to ${PF[p].name}` : canAdd ? `Add ${c.name} on ${PF[p].name}` : `${c.name} isn't on ${PF[p].name}`;
          return (
            <button key={p} role="menuitem" className={cx(p === cur && "cur", !has && "off")} title={note} aria-label={note} disabled={!has && !canAdd}
              onClick={!has ? () => add(p) : to ? () => switchChat(to, p) : () => pickPf(c.id, p)}><Pfb pf={p} size={28} />{!has && canAdd ? <span className="pf-add"><Icon n="plus" c="s14" /></span> : null}</button>
          );
        })}
      </div>
    </>
  );
}

/** The button (the current app's logo) for the top bar; it opens the column. */
export function PfPicker({ c }: { c: ChatView }) {
  const s = useStore();
  const cur = c.cur || c.pf;
  return (
    <button className="pfchip" onClick={togglePfMenu} aria-expanded={s.pfMenu} aria-haspopup="menu"
      aria-label={`Replying on ${PF[cur].name}. Change app`} title={`Replying on ${PF[cur].name}`}><Pfb pf={cur} size={30} /></button>
  );
}
