/* Profile tab: your photo, connected apps, mode tiles, soft landing, who can reach you, emergency log. */
import { openSheet, toast, toggleSoft } from "../state/actions";
import { REACH, cx, isDown } from "../state/selectors";
import { useStore } from "../state/store";
import { setPhotoFrom, removePhoto } from "../state/profileActions";
import { MyPhoto } from "./Avatar";
import { BackToBase } from "./HeadNav";
import { Icon, PF_KEYS, Pfb } from "./Icons";
import { Toggle } from "./SRow";

export function Profile() {
  const s = useStore();
  const r = REACH[s.modes.reach], off = s.modes.offline;
  const modes = () => openSheet("modes");
  return (
    <div className="scroll">
      <header className="ph"><BackToBase /><span /><button className="gc glass press" aria-label="More" onClick={() => openSheet("memenu")}><Icon n="more" /></button></header>
      <div className="prof">
        <label className="myph-pick press" aria-label="Change your photo">
          <MyPhoto cls="big" /><span className="myph-cam"><Icon n="camera" c="s18" /></span>
          <input type="file" accept="image/*" hidden onChange={e => { void setPhotoFrom(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <button className="myname press" onClick={() => openSheet("editme")} aria-label={`Edit profile: ${s.me.name}`}>
          <h3>{s.me.name}</h3><Icon n="pencil" c="s16" /></button>
        {s.me.about ? <div className="myabout">{s.me.about}</div> : null}
        <div className="on-l">{off ? "appear offline · read receipts held" : "online"}</div>
        {s.me.photo ? <button className="myph-rm" onClick={() => void removePhoto()}>Remove photo</button> : null}
        <div className="apps">{PF_KEYS.map(p => <Pfb key={p} pf={p} size={34} cls={isDown(s, p) ? "off" : ""} />)}</div>
        <div className="tiles">
          <button className={cx("tile", s.modes.reach !== "all" && "on")} onClick={modes}><Icon n={r.icon} /><span>{r.name}</span></button>
          <button className={cx("tile", off && "on")} onClick={modes}><Icon n={off ? "cloud" : "user"} /><span>{off ? "Offline" : "Online"}</span></button>
          <button className="tile" onClick={() => toast("1 emergency got through today: Irina at 08:29")}><Icon n="siren" /><span>Emergency log</span></button>
        </div>
        <div className="grp">
          <button className="srow" onClick={toggleSoft}><span className="sq"><Icon n="moon" /></span>
            <span><div className="t">Soft landing</div><div className="d">When a mode ends, nobody sees you come back until you answer</div></span>
            <Toggle on={s.modes.softLanding} /></button>
          <button className="srow" onClick={modes}><span className="sq"><Icon n="shield" /></span>
            <span><div className="t">Who can reach you</div><div className="d">{r.name}. {r.desc}. Emergencies always come through</div></span></button>
          <button className="srow" onClick={() => toast("1 emergency got through today: Irina at 08:29")}><span className="sq"><Icon n="siren" /></span>
            <span><div className="t">Emergency log</div><div className="d">1 today</div></span></button>
        </div>
      </div>
    </div>
  );
}
