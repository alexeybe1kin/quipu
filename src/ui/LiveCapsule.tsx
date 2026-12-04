/* Emergency live capsule: collapsed it shows who needs you; open it shows their last messages, why it was rated urgent, and Reply / Handled. */
import { handleEmergency, openChat } from "../state/actions";
import { REACH, isEm } from "../state/selectors";
import { useStore } from "../state/store";
import { Avatar } from "./Avatar";
import { Icon, PF } from "./Icons";

export function LiveCapsule({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const s = useStore();
  const em = s.chats.find(c => isEm(c, s));
  if (!em) return null;
  const how = (em.emReason ? `AI: ${em.emReason}` : "Rated an emergency by AI") + (s.modes.reach === "all" ? "" : `. Got through ${REACH[s.modes.reach].name}`);
  const unread = em.unread ? `${em.unread} unread` : "unread";
  return (
    <div className="live glass" data-open={open} role="alert">
      <div className="live-top">
        <button className="live-tog" onClick={onToggle} aria-expanded={open}><Avatar c={em} cls="sm" />
          <span className="tx"><b>{em.name} needs you</b><span className="s">{PF[em.pf].name} · {unread}</span></span>
          <span className="chev"><Icon n="chev" c="s20" /></span></button>
      </div>
      <div className="live-body" inert={!open}><div><div className="live-in">
        {em.msgs.slice(-2).map(m => <div key={m.id}><span className="q">{m.t}</span></div>)}
        <p className="ai">{how}</p>
        <div className="la">
          <button className="press" onClick={() => openChat(em.id)}>Reply</button>
          <button className="press" onClick={() => handleEmergency(em.id)}>Handled</button>
        </div>
      </div></div></div>
    </div>
  );
}
