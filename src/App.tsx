/* Quipu app shell: left pane (tab screen + tab bar), right pane (open chat, else Home or AI on wide screens), sheets and toast. */
import { useEffect } from "react";
import { init } from "./state/actions";
import { chatById, cx } from "./state/selectors";
import { useStore } from "./state/store";
import { Chat } from "./ui/Chat";
import { ChatList } from "./ui/ChatList";
import { AiScreen } from "./ui/AiScreen";
import { Home } from "./ui/Home";
import { Logo } from "./ui/Logo";
import { Profile } from "./ui/Profile";
import { Settings } from "./ui/Settings";
import { Sheets } from "./ui/Sheets";
import { TabBar } from "./ui/TabBar";
import { Toast } from "./ui/Toast";
import { useEscape, useGlassLight, useWide } from "./ui/hooks";

export default function App() {
  const s = useStore();
  const wide = useWide();
  useGlassLight();
  useEscape();
  useEffect(() => { void init(); }, []);
  const tab = s.tab;
  const c = chatById(s, s.open);
  if (!s.ready) return <div className="boot" role="status" aria-label="Opening Quipu"><Logo size={72} /></div>;
  /* Wide: Home and AI fill the right pane, so the left pane keeps the chat list. */
  const paneTab = wide && (tab === "home" || tab === "ai");
  const screen = tab === "chats" || paneTab ? <ChatList /> : tab === "home" ? <Home inPane={false} /> : tab === "ai" ? <AiScreen inPane={false} />
    : tab === "settings" ? <Settings /> : <Profile />;
  const pane = tab === "ai" ? <AiScreen inPane /> : <Home inPane />;
  return (
    <>
      <div className={cx("app", c && "open")} id="app">
        <aside className="left">{screen}<TabBar tab={tab} /></aside>
        <main className="mid">{c ? <Chat key={c.id} c={c} /> : wide ? pane : null}</main>
      </div>
      <div id="layer"><Sheets wide={wide} /><Toast /></div>
    </>
  );
}
