/* Quipu app shell: left pane (tab screen + tab bar), right pane (open chat, else Home or AI on wide screens), sheets and toast. */
import { useEffect, useState } from "react";
import { init } from "./state/actions";
import { chatById, cx } from "./state/selectors";
import { setState, useStore } from "./state/store";
import { Chat } from "./ui/Chat";
import { ChatList } from "./ui/ChatList";
import { AiScreen } from "./ui/AiScreen";
import { Home } from "./ui/Home";
import { FeedScreen, PhoneFeed } from "./ui/FeedScreen";
import { listenForSaves } from "./state/feed";
import { PaneSwitch } from "./ui/PaneSwitch";
import { Logo } from "./ui/Logo";
import { Profile } from "./ui/Profile";
import { Settings } from "./ui/Settings";
import { SettingsPage } from "./ui/SettingsPage";
import { LockScreen } from "./ui/LockScreen";
import { connState, pickDemo } from "./core/conn";
import { ServerGate } from "./ui/ServerForm";
import { Setup, markSetupDone, setupDone } from "./ui/Setup";
import { Sheets } from "./ui/Sheets";
import { TabBar } from "./ui/TabBar";
import { Toast } from "./ui/Toast";
import { Viewer } from "./ui/Viewer";
import { useEscape, useGlassLight, useWide } from "./ui/hooks";

export default function App() {
  const s = useStore();
  const wide = useWide();
  const [setup, setSetup] = useState(() => !setupDone());
  useGlassLight();
  useEscape();
  const [conn, setConn] = useState(() => connState().k !== "ask"); // false: no server yet, the connect screen shows
  useEffect(() => { if (conn) { void init(); void listenForSaves(); } }, [conn]);
  /* Wide: Home, AI and Feed live in the right pane, not in the tab bar (e.g. after the window grows from phone width). */
  const inPane = s.tab === "home" || s.tab === "ai" || s.tab === "feed" ? s.tab : null;
  useEffect(() => { if (wide && inPane) setState({ pane: inPane, tab: "chats" }); }, [wide, inPane]);

  const tab = wide && inPane ? "chats" : s.tab;
  const c = chatById(s, s.open);
  if (!conn) return <ServerGate onDone={() => setConn(true)} onDemo={() => { pickDemo(); setConn(true); }} />;
  if (!s.ready) return <div className="boot" role="status" aria-label="Opening Quipu"><Logo size={72} /></div>;
  const screen = tab === "chats" ? <ChatList /> : tab === "home" ? <Home inPane={false} /> : tab === "ai" ? <AiScreen inPane={false} />
    : tab === "feed" ? <PhoneFeed /> : tab === "settings" ? (s.page && !wide ? <SettingsPage wide={false} /> : <Settings />) : <Profile />;
  const pane = <><PaneSwitch pane={s.pane} />{s.pane === "ai" ? <AiScreen inPane /> : s.pane === "feed" ? <FeedScreen /> : <Home inPane />}</>;
  return (
    <>
      <div className={cx("app", c && "open")} id="app">
        <aside className="left">{screen}<TabBar tab={tab} wide={wide} /></aside>
        <main className="mid">{c ? <Chat key={c.id} c={c} /> : wide && tab === "settings" && s.page ? <SettingsPage wide /> : wide ? pane : null}</main>
      </div>
      <div id="layer"><Sheets wide={wide} /><Toast /></div>
      <Viewer />
      {setup ? <Setup onDone={() => { markSetupDone(); setSetup(false); }} /> : null}
      <LockScreen />
    </>
  );
}
