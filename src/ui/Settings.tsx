/* Settings tab: your card, connected apps, notifications, modes, emergency rules, AI, privacy, folders, priorities. */
import { goTab, openSheet, toast } from "../state/actions";
import { REACH, isDown, linkedBridges } from "../state/selectors";
import { notifyState, toggleNotify } from "../state/notify";
import type { NotifyState } from "../state/notify";
import { useStore } from "../state/store";
import { MyPhoto } from "./Avatar";
import { Logo } from "./Logo";
import { Icon, PF, Pfb } from "./Icons";
import type { IconName } from "./Icons";

function Row({ sq, t, d, onClick }: { sq: IconName; t: string; d: string; onClick?: () => void }) {
  return (
    <button className="srow" onClick={onClick || (() => toast(t))}>
      <span className="sq"><Icon n={sq} /></span><span><div className="t">{t}</div><div className="d">{d}</div></span>
    </button>
  );
}

const NOTIFY_LABEL: Record<NotifyState, string> = {
  on: "On. They follow your Modes. Tap to turn off",
  off: "Off. Tap to turn on",
  blocked: "Blocked. Allow them in your browser or system settings",
  unsupported: "This browser can't show notifications",
};

export function Settings() {
  const s = useStore();
  const r = REACH[s.modes.reach];
  const linked = linkedBridges(s);
  const down = linked.filter(b => isDown(s, b.pf));
  const apps = !linked.length ? "None connected yet"
    : down.length ? `${down.map(b => PF[b.pf].name).join(", ")} disconnected` : `All ${linked.length} connected`;
  return (
    <div className="scroll">
      <header className="ph"><span className="sp" /><h2>Settings</h2>
        <div className="gp glass"><button aria-label="Search settings"><Icon n="search" /></button><button aria-label="More" onClick={() => openSheet("memenu")}><Icon n="more" /></button></div></header>
      <div className="grp"><button className="mycard" onClick={() => goTab("profile")}><MyPhoto />
        <span><b>{s.me.name}</b><span>{s.me.about || `${s.modes.offline ? "appear offline" : "online"} · ${r.name}`}</span></span></button></div>
      <div className="grp">
        <button className="srow" onClick={() => openSheet("apps")}><span className="sq"><Icon n="link" /></span>
          <span><div className="t">Connected apps</div><div className="d">{apps}</div></span>
          <span className="lgs">{linked.map(b => <Pfb key={b.pf} pf={b.pf} size={22} cls={isDown(s, b.pf) ? "off" : ""} />)}</span></button>
        <Row sq="bell" t="Notifications" d={NOTIFY_LABEL[notifyState()]} onClick={() => void toggleNotify()} />
        <Row sq={r.icon} t="Modes" d={`${r.name}${s.modes.offline ? ", appear offline" : ""}`} onClick={() => openSheet("modes")} />
        <Row sq="siren" t="Emergency rules" d="Who can break through and how" />
      </div>
      <div className="grp">
        <Row sq="wand" t="AI" d={s.aiConf ? `Ask AI uses ${s.aiConf.name}` : "Which model answers Ask AI"} onClick={() => openSheet("ai")} />
        <Row sq="key" t="Keys" d="Vision, GIPHY, Telegram. Kept on your server" onClick={() => openSheet("keys")} />
        <Row sq="eye" t="Privacy" d="Read receipts, last seen, peek" />
        <Row sq="folder" t="Chat folders" d="By app, by label" />
        <Row sq="star" t="Priorities" d="Who matters most, 1 to 5" onClick={() => openSheet("prios")} />
      </div>
      <div className="grp"><h4>Help</h4><Row sq="siren" t="Emergency log" d="1 emergency got through today" /></div>
      <div className="about"><Logo size={40} /><b>Quipu</b><span>All your chats in one place</span></div>
    </div>
  );
}
