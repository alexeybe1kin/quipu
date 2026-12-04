/* The modes pill in page headers, the active-mode banner and the bridge-down banner. */
import { endModes, fixBridge, openSheet } from "../state/actions";
import { REACH, cx, downSince, isDown } from "../state/selectors";
import { useStore } from "../state/store";
import { Icon, PF, PF_KEYS, Pfb } from "./Icons";

/** One labelled mode control: who can reach you, plus a cloud when you appear offline. Always opens the Modes sheet. */
export function ModePill() {
  const { modes } = useStore();
  const r = REACH[modes.reach];
  return (
    <button className={cx("mpill glass press", (modes.reach !== "all" || modes.offline) && "on")} onClick={() => openSheet("modes")}
      aria-label={`Modes: ${r.name}, you appear ${modes.offline ? "offline" : "online"}`}>
      <Icon n={r.icon} c="s18" /><span>{r.name}</span>{modes.offline ? <Icon n="cloud" c="s16" /> : null}
    </button>
  );
}

export function ModeBanner() {
  const { modes } = useStore();
  const parts = [modes.reach !== "all" ? `${REACH[modes.reach].name} · ${modes.until.toLowerCase()}` : "",
    modes.offline ? "You appear offline. Read receipts held" : ""].filter(Boolean);
  if (!parts.length) return null;
  const icon = modes.reach === "never" ? "shield" : modes.reach === "dnd" ? "moon" : "cloud";
  return (
    <div className="banner"><span className="ico"><Icon n={icon} c="s18" /></span>
      <div className="tx">{parts[0]}<small>{parts[1] || "Emergencies still come through"}</small></div>
      <button className="bb press" onClick={endModes}>End</button></div>
  );
}

/** The first connected app that is down, if any. */
export function BridgeBanner() {
  const s = useStore();
  const pf = PF_KEYS.find(p => isDown(s, p));
  if (!pf) return null;
  return (
    <div className="banner"><Pfb pf={pf} size={32} cls="off" />
      <div className="tx">{PF[pf].name} disconnected<small>{downSince(s, pf)}. Messages there may be late</small></div>
      <button className="bb press" onClick={() => fixBridge(pf)}>Fix</button></div>
  );
}
