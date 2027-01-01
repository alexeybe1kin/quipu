/* Floating glass tab bar with the sliding liquid indicator. Phones: Home and Chats, and Feed in the
   Android app (the rest is in the page headers, HeadNav); on AI, Settings and Profile the one they were opened from stays lit. Wide screens: the bar
   belongs to the left pane (Chats, Settings, Profile); Home and AI switch in the right pane (PaneSwitch). */
import { useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { goTab } from "../state/actions";
import { feedSupported } from "../state/feed";
import { cx } from "../state/selectors";
import { useStore } from "../state/store";
import type { Tab } from "../state/store";
import { MyPhoto } from "./Avatar";
import { Icon } from "./Icons";
import { visible } from "./motion";

export function TabBar({ tab, wide }: { tab: Tab; wide: boolean }) {
  const s = useStore();
  const bar = useRef<HTMLElement>(null);
  const ind = useRef<HTMLSpanElement>(null);
  const unread = s.chats.filter(c => c.unread && !c.muted && !c.archived).length;

  /* Slide to the active tab; `instant` jumps without the spring (first place, resize). */
  const place = (instant: boolean) => {
    const tb = bar.current, el = ind.current;
    if (!tb || !el || !visible(tb)) return;
    const on = tb.querySelector<HTMLButtonElement>("button.on");
    if (!on) { el.style.width = "0"; return; }
    if (instant) el.style.transition = "none";
    el.style.transform = `translateX(${on.offsetLeft}px)`;
    el.style.width = on.offsetWidth + "px";
    if (instant) { void el.offsetWidth; el.style.transition = ""; }
  };
  useLayoutEffect(() => place(false));
  useEffect(() => {
    let t: number | undefined;
    const onResize = () => { window.clearTimeout(t); t = window.setTimeout(() => place(true), 120); };
    window.addEventListener("resize", onResize);
    return () => { window.clearTimeout(t); window.removeEventListener("resize", onResize); };
  }, []);

  const lit = wide || tab === "feed" ? tab : s.base;
  const feed = !wide && feedSupported();
  const t = (id: Tab, icon: ReactNode, label: string) => (
    <button className={cx(lit === id && "on")} onClick={() => goTab(id)}>
      {icon}{label}{id === "chats" && unread ? <span className="dot">{unread}</span> : null}
    </button>
  );
  return (
    <nav ref={bar} className={cx("tabbar glass", !wide && (feed ? "three" : "two"))} aria-label="Main"><span ref={ind} className="ind" />
      {wide ? null : t("home", <Icon n="home" />, "Home")}
      {t("chats", <Icon n="chats" />, "Chats")}
      {feed ? t("feed", <Icon n="play" />, "Feed") : null}
      {wide ? t("settings", <Icon n="gear" />, "Settings") : null}
      {wide ? t("profile", <MyPhoto cls="face" />, "Profile") : null}
    </nav>
  );
}
