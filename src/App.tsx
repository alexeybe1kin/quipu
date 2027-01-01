/* Quipu app shell: left pane (tab screen + tab bar), right pane (open chat, else Home or AI on wide screens), sheets and toast. */
import { useEffect, useMemo, useRef, useState } from "react";
import { init } from "./state/actions";
import { chatById, cx } from "./state/selectors";
import { setState, useStore } from "./state/store";
import type { Tab } from "./state/store";
import { Chat } from "./ui/Chat";
import { ChatList } from "./ui/ChatList";
import { AiScreen } from "./ui/AiScreen";
import { Home } from "./ui/Home";
import { FeedScreen, PhoneFeed } from "./ui/FeedScreen";
import { refreshPhone } from "./state/contactList";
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
import { SLIDE_MS, useLinger, useScreenMotion } from "./ui/motion";

/** How deep a screen lies: a deeper one comes in from the right. Its Settings pages lie one or two further. */
const DEPTH: Record<Tab, number> = { home: 0, chats: 1, feed: 2, ai: 2, settings: 2, profile: 2 };

export default function App() {
  const s = useStore();
  const wide = useWide();
  const [setup, setSetup] = useState(() => !setupDone());
  useGlassLight();
  useEscape();
  const [conn, setConn] = useState(() => connState().k !== "ask"); // false: no server yet, the connect screen shows
  useEffect(() => { if (conn) { void init(); void listenForSaves(); void refreshPhone(); } }, [conn]);
  /* Wide: Home, AI and Feed live in the right pane, not in the tab bar (e.g. after the window grows from phone width). */
  const inPane = s.tab === "home" || s.tab === "ai" || s.tab === "feed" ? s.tab : null;
  useEffect(() => { if (wide && inPane) setState({ pane: inPane, tab: "chats" }); }, [wide, inPane]);

  const c = chatById(s, s.open);
  /* Phones: the chat slides over the list, and stays drawn while it slides away. */
  const { shown: chat, phase } = useLinger(c, wide ? 0 : SLIDE_MS);
  /* A chat opened from Home belongs to Chats; the list is swapped in once the chat covers it. */
  const under = useRef(s.tab);
  if (phase !== "in") under.current = s.tab;
  const tab = wide && inPane ? "chats" : under.current;
  const page = tab === "settings" && !wide ? s.page : null;
  const box = useRef<HTMLDivElement>(null);
  useScreenMotion(box, page ? `${page.k}:${page.id ?? ""}` : tab, DEPTH[tab] + (page ? page.back ? 2 : 1 : 0));
  /* Kept as they are when only the slide ends: each reads the store itself, and drawing them again would cost a long frame. */
  const paged = !!page;
  const screen = useMemo(() => (tab === "chats" ? <ChatList /> : tab === "home" ? <Home inPane={false} /> : tab === "ai" ? <AiScreen inPane={false} />
    : tab === "feed" ? <PhoneFeed /> : tab === "settings" ? (paged ? <SettingsPage wide={false} /> : <Settings />) : <Profile />), [tab, paged]);
  const open = useMemo(() => (chat ? <Chat key={chat.id} c={chat} /> : null), [chat]);
  if (!conn) return <ServerGate onDone={() => setConn(true)} onDemo={() => { pickDemo(); setConn(true); }} />;
  if (!s.ready) return <div className="boot" role="status" aria-label="Opening Quipu"><Logo size={72} /></div>;
  const pane = <><PaneSwitch pane={s.pane} />{s.pane === "ai" ? <AiScreen inPane /> : s.pane === "feed" ? <FeedScreen /> : <Home inPane />}</>;
  return (
    <>
      <div className={cx("app", chat && "open", phase)} id="app">
        <aside className="left"><div className="screen" ref={box}>{screen}</div><TabBar tab={tab} wide={wide} /></aside>
        <main className="mid" inert={phase === "out"}>{open ?? (wide && tab === "settings" && s.page ? <SettingsPage wide /> : wide ? pane : null)}</main>
      </div>
      <div id="layer"><Sheets wide={wide} /><Toast /></div>
      <Viewer />
      {setup ? <Setup onDone={() => { markSetupDone(); setSetup(false); }} /> : null}
      <LockScreen />
    </>
  );
}
