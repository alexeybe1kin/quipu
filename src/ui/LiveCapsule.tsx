/* Emergency live capsule: collapsed it shows who and Call; open it shows the last messages, the AI note and actions. */
import { markHandled, openChat, toast } from "../state/actions";
import { REACH, isEm } from "../state/selectors";
import { useStore } from "../state/store";
import { Avatar } from "./Avatar";
import { Icon, PF } from "./Icons";

export function LiveCapsule({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const s = useStore();
  const em = s.chats.find(c => isEm(c, s));
  if (!em) return null;
  const how = s.modes.reach === "all" ? "Rated emergency by AI" : "Got through " + REACH[s.modes.reach].name;
  const callIt = () => toast(`Opening ${PF[em.pf].name} to call ${em.name}`);
  return (
    <div className="live glass" data-open={open} role="alert">
      <div className="live-top">
        <button className="live-tog" onClick={onToggle} aria-expanded={open}><Avatar c={em} cls="sm" />
          <span className="tx"><b>{em.name} needs you</b><span className="s">{PF[em.pf].name} · 4 messages since 07:55</span></span>
          <span className="chev"><Icon n="chev" c="s20" /></span></button>
        <button className="callc press" onClick={callIt} aria-label={`Call ${em.name}`}><Icon n="phone" c="s20" /></button>
      </div>
      <div className="live-body" inert={!open}><div><div className="live-in">
        {em.msgs.slice(-2).map(m => <div key={m.id}><span className="q">{m.t}</span></div>)}
        <p className="ai">{how}. Unread for 10 h. She hasn't tried to call.</p>
        <div className="la">
          <button className="press lcall" onClick={callIt}><Icon n="phone" c="s18" />Call</button>
          <button className="press" onClick={() => openChat(em.id)}>Reply</button>
          <button className="press" onClick={markHandled}>Handled</button>
        </div>
      </div></div></div>
    </div>
  );
}
