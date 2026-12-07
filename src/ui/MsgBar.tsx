/* The icon bar that shows over a message under the mouse: Reply, React, Copy, Forward, Info. */
import { useState } from "react";
import type { MouseEvent } from "react";
import { QUICK_REACTS, copyText, openForward, openInfo, react, startReply } from "../state/msgActions";
import type { ChatView, MsgView } from "../state/store";
import { Emo } from "./Emoji";
import { Icon } from "./Icons";

export function MsgBar({ c, m }: { c: ChatView; m: MsgView }) {
  const [rx, setRx] = useState(false); // the quick reactions take the bar's place
  const stop = (e: MouseEvent) => e.stopPropagation();
  const mine = new Set((m.reacts ?? []).filter(r => r.me).map(r => r.k));
  return (
    <div className="mbar" role="toolbar" aria-label="Message actions" onClick={stop} onDoubleClick={stop} onMouseLeave={() => setRx(false)}>
      {rx ? (
        <>
          {QUICK_REACTS.map(k => (
            <button key={k} type="button" className={mine.has(k) ? "emo on" : "emo"} aria-label={mine.has(k) ? `Remove ${k}` : `React ${k}`}
              onClick={() => { react(c.id, m.id, k); setRx(false); }}><Emo t={k} /></button>
          ))}
          <button type="button" title="Back" aria-label="Back" onClick={() => setRx(false)}><Icon n="close" c="s18" /></button>
        </>
      ) : (
        <>
          <button type="button" title="Reply" aria-label="Reply" onClick={() => startReply(m.id)}><Icon n="reply" c="s18" /></button>
          <button type="button" title="React" aria-label="React" onClick={() => setRx(true)}><Icon n="smile" c="s18" /></button>
          {m.t ? <button type="button" title="Copy text" aria-label="Copy text" onClick={() => copyText(m.t)}><Icon n="copy" c="s18" /></button> : null}
          {m.poll || m.notice ? null
            : <button type="button" title="Forward" aria-label="Forward" onClick={() => openForward(c.id, m.id)}><Icon n="forward" c="s18" /></button>}
          <button type="button" title="Info" aria-label="Info" onClick={() => openInfo(c.id, m.id)}><Icon n="info" c="s18" /></button>
        </>
      )}
    </div>
  );
}
