/* A phone call in the chat, drawn like WhatsApp's: a round icon, what it was, how it went, and the time in the corner.
 * Quipu does not carry calls, so a tap opens the person in the app the call came from. */
import type { ReactNode } from "react";
import "../styles/call.css";
import { canOpen, openCaller, useOpening } from "../state/callActions";
import type { ChatView, MsgView } from "../state/store";
import type { Call } from "../core/types";
import { Icon, PF } from "./Icons";
import { callLength, callTitle } from "./format";

/** The line under the title: how long it took, how it ended, or what a tap does. Never more than the app told us. */
function detail(k: Call, me: boolean, app: string, tap: boolean): string {
  if (k.secs) return callLength(k.secs);
  if (k.end === "declined") return "Declined";
  if (k.end === "missed") return me ? "No answer" : tap ? `Call back in ${app}` : `In ${app}`;
  if (k.end === "ended") return "Ended";
  return tap ? `Tap to open ${app}` : `In ${app}`;
}

export function CallCard({ c, m, meta }: { c: ChatView; m: MsgView; meta: ReactNode }) {
  const opening = useOpening() === m.id;
  const k = m.call;
  if (!k) return null;
  const me = !!m.me, app = PF[m.pf ?? c.pf].name, tap = canOpen(c, m);
  const missed = k.end === "missed" && !me;
  const title = callTitle(m), sub = opening ? `Opening ${app}…` : detail(k, me, app, tap);
  const inside = (
    <>
      <span className={missed ? "call-ic miss" : "call-ic"} aria-hidden="true">
        <Icon n={k.kind === "video" ? (missed ? "videoMissed" : me ? "videoOut" : "videoIn") : missed ? "callMissed" : me ? "callOut" : "callIn"} />
      </span>
      <span className="call-b"><b>{title}</b><span className="call-s">{sub}</span></span>
    </>
  );
  return (
    <div className="call" dir="ltr">
      {tap ? (
        <button type="button" className="call-t" aria-label={`${title}, ${sub}. Open ${app}`} aria-busy={opening}
          onDoubleClick={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); void openCaller(c, m); }}>{inside}</button>
      ) : <div className="call-t">{inside}</div>}
      {meta}
    </div>
  );
}
