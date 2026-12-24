/* Settings tab: your card, then one row per page. Each row says the current value, so you rarely need to open it.
   Pages open full screen on phones and in the right pane on wide screens (SettingsPage). */
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { devMode, setDevMode, setShowTestChats, showTestChats } from "../core/devMode";
import { goTab, openPage, toast } from "../state/actions";
import { REACH, cx, isDown, linkedBridges, noReceipts } from "../state/selectors";
import { notifyState, toggleNotify } from "../state/notify";
import type { NotifyState } from "../state/notify";
import { langName, useLang } from "../state/lang";
import { useLock } from "../state/lock";
import { useStreak } from "../state/streakActions";
import { useStore } from "../state/store";
import { useUiSize } from "../state/uiSize";
import type { PageKind } from "../state/store";
import { MyPhoto } from "./Avatar";
import { BackToBase } from "./HeadNav";
import { Logo } from "./Logo";
import { Icon, PF, Pfb } from "./Icons";
import type { IconName } from "./Icons";
import { Toggle } from "./SRow";
import { serverLabel } from "./ServerPage";

const NOTIFY_LABEL: Record<NotifyState, string> = {
  on: "On. They follow your Modes",
  off: "Off",
  blocked: "Blocked. Allow them in your browser or system settings",
  unsupported: "This browser can't show notifications",
};

function Row({ k, sq, t, d, extra }: { k: PageKind; sq: IconName; t: string; d: string; extra?: ReactNode }) {
  const { page } = useStore();
  const on = page?.k === k || (k === "folders" && page?.k === "list") || (k === "streak" && page?.k === "streakChat");
  return (
    <button className={cx("srow", on && "on")} onClick={() => openPage(k)} aria-current={on ? "page" : undefined}>
      <span className="sq"><Icon n={sq} /></span><span><div className="t">{t}</div><div className="d">{d}</div></span>
      {extra}<Icon n="chev" c="s18 chev" />
    </button>
  );
}

const DEV_TAPS = 7;
const TAP_GAP_MS = 1500;

/** The Quipu logo at the bottom; 7 quick taps turn developer mode on or off. */
function About({ onDev }: { onDev: (on: boolean) => void }) {
  const taps = useRef({ n: 0, at: 0 });
  function tap() {
    const now = Date.now(), t = taps.current;
    t.n = now - t.at < TAP_GAP_MS ? t.n + 1 : 1;
    t.at = now;
    if (t.n < DEV_TAPS) return;
    t.n = 0;
    const on = !devMode();
    setDevMode(on);
    onDev(on);
    toast(on ? "Developer mode on" : "Developer mode off");
    if (!on && showTestChats()) window.location.reload(); // test chats were showing: hide them again
  }
  return <div className="about" onClick={tap}><Logo size={40} /><b>Quipu</b><span>All your chats in one place</span></div>;
}

/** Developer switches; only after 7 taps on the logo. Changing one reloads so the chat list follows it. */
function Developer() {
  const on = showTestChats();
  function flip() {
    setShowTestChats(!on);
    window.location.reload();
  }
  return (
    <div className="grp">
      <h4>Developer</h4>
      <button className="srow" onClick={flip}>
        <span className="sq"><Icon n="eye" /></span>
        <span><div className="t">Show test chats</div><div className="d">Plain Matrix chats from the test server</div></span>
        <Toggle on={on} />
      </button>
    </div>
  );
}

export function Settings() {
  const [dev, setDev] = useState(devMode);
  const s = useStore();
  const lock = useLock();
  const lang = useLang();
  const uiSize = useUiSize();
  const r = REACH[s.modes.reach];
  const linked = linkedBridges(s);
  const down = linked.filter(b => isDown(s, b.pf));
  const apps = !linked.length ? "None connected yet"
    : down.length ? `${down.map(b => PF[b.pf].name).join(", ")} disconnected` : `All ${linked.length} connected`;
  const pass = s.chats.filter(c => c.dndPass).length;
  const offReceipts = s.chats.filter(noReceipts).length;
  const starred = s.chats.filter(c => c.prio >= 4).length;
  const notify = notifyState();
  const streak = useStreak();
  const streakOn = streak?.chats.filter(c => c.on).length ?? 0;
  return (
    <div className="scroll">
      <header className="ph"><BackToBase /><h2>Settings</h2><span className="sp" /></header>
      <div className="grp"><button className="mycard" onClick={() => goTab("profile")}><MyPhoto />
        <span><b>{s.me.name}</b><span>{s.me.about || `${s.modes.offline ? "appear offline" : "online"} · ${r.name}`}</span></span></button></div>
      <div className="grp">
        <Row k="server" sq="home" t="Server" d={serverLabel()} />
        <Row k="apps" sq="link" t="Connected apps" d={apps}
          extra={<span className="lgs">{linked.map(b => <Pfb key={b.pf} pf={b.pf} size={22} cls={isDown(s, b.pf) ? "off" : ""} />)}</span>} />
        <button className="srow" onClick={() => void toggleNotify()} disabled={notify === "unsupported" || notify === "blocked"}>
          <span className="sq"><Icon n="bell" /></span><span><div className="t">Notifications</div><div className="d">{NOTIFY_LABEL[notify]}</div></span>
          {notify === "on" || notify === "off" ? <Toggle on={notify === "on"} /> : null}
        </button>
        <Row k="modes" sq={r.icon} t="Modes" d={`${r.name}${s.modes.offline ? ", appear offline" : ""}`} />
        <Row k="emergency" sq="siren" t="Emergencies" d={pass ? `${pass} ${pass === 1 ? "person" : "people"} can always reach you` : "Only emergencies get through modes"} />
      </div>
      <div className="grp">
        <Row k="ai" sq="ai" t="AI" d={s.aiConf ? s.aiConf.name : "Which model answers Ask AI"} />
        <Row k="keys" sq="key" t="Keys" d="AI, Vision, GIPHY, Telegram" />
        <Row k="speech" sq="mic" t="Speech" d="Dictation and voice messages as text" />
        <Row k="lang" sq="globe" t="Translation" d={`Into ${langName(lang.to)}${lang.auto ? ", automatic" : ""}`} />
      </div>
      <div className="grp">
        <Row k="size" sq="size" t="Interface size" d={`${uiSize}%`} />
        <Row k="lock" sq="shield" t="App lock" d={!lock.enabled ? "Off" : lock.bio ? "PIN and fingerprint" : "PIN"} />
        <Row k="privacy" sq="eye" t="Privacy" d={`${s.modes.offline ? "Appear offline. " : ""}${offReceipts ? `No read receipts for ${offReceipts}` : "Read receipts on for everyone"}`} />
      </div>
      <div className="grp">
        <Row k="folders" sq="folder" t="Chat lists" d={s.lists.length ? s.lists.map(l => l.name).join(", ") : "Family, Friends, Work…"} />
        <Row k="prios" sq="star" t="Priorities" d={starred ? `${starred} chat${starred === 1 ? "" : "s"} with 4 or 5 stars` : "Who matters most"} />
        <Row k="streak" sq="flame" t="Streaks" d={streakOn && streak ? `On for ${streakOn} TikTok chat${streakOn === 1 ? "" : "s"} · ${streak.conf.at}` : "Keep TikTok streaks alive"} />
      </div>
      {dev ? <Developer /> : null}
      <About onDev={setDev} />
    </div>
  );
}
