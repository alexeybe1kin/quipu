/* Quipu app shell: left pane (tab screen + tab bar), right pane (open chat, or Home on wide screens), sheets and toast. */
import { useEffect } from "react";
import { init } from "./state/actions";
import { chatById, cx } from "./state/selectors";
import { setState, useStore } from "./state/store";
import { Chat } from "./ui/Chat";
import { ChatList } from "./ui/ChatList";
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
  /* Home is the right pane on wide screens, so it is not a tab there. */
  useEffect(() => { if (wide && s.tab === "home") setState({ tab: "chats" }); }, [wide, s.tab]);

  const tab = wide && s.tab === "home" ? "chats" : s.tab;
  const c = chatById(s, s.open);
  if (!s.ready) return <div className="boot" role="status" aria-label="Opening Quipu"><Logo size={72} /></div>;
  const screen = tab === "chats" ? <ChatList /> : tab === "home" ? <Home inPane={false} /> : tab === "settings" ? <Settings /> : <Profile />;
  return (
    <>
      <div className={cx("app", c && "open")} id="app">
        <aside className="left">{screen}<TabBar tab={tab} wide={wide} /></aside>
        <main className="mid">{c ? <Chat key={c.id} c={c} /> : wide ? <Home inPane /> : null}</main>
      </div>
      <div id="layer"><Sheets wide={wide} /><Toast /></div>
    </>
  );
}
