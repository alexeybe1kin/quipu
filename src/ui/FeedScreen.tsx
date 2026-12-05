/* Feed (third tab of the right pane, desktop app): TikTok or Instagram, signed in by you, with the clutter hidden
   and a "Save for…" button on each video. 15 minutes a day; the time counts only while the feed is on screen. */
import { useEffect, useRef, useState } from "react";
import { FEED_LIMIT_MS, addUsed, feedSite, feedSupported, hideFeed, saveFromFeed, showFeed, usedToday } from "../state/feed";
import { Icon } from "./Icons";
import { useStore } from "../state/store";
import { cx } from "../state/selectors";

const SITES = ["TikTok", "Instagram"] as const;
const TICK_MS = 1_000;

const left = (used: number) => {
  const s = Math.max(0, Math.ceil((FEED_LIMIT_MS - used) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} left`;
};

export function FeedScreen() {
  const s = useStore();
  const box = useRef<HTMLDivElement>(null);
  const [site, setSite] = useState(0);
  const [used, setUsed] = useState(usedToday);
  const [error, setError] = useState<string | null>(null);
  const done = used >= FEED_LIMIT_MS;
  const covered = !!s.sheet || !!s.msgMenu; // a sheet or menu on top: the native feed would hide it
  const visible = feedSupported() && !done && !covered;

  /* Place the feed over the box, keep it there as the window changes, hide it when it should not show. */
  useEffect(() => {
    const el = box.current;
    if (!visible || !el) { void hideFeed(); return; }
    const place = () => {
      const r = el.getBoundingClientRect();
      showFeed(site, { x: r.left, y: r.top, w: r.width, h: r.height }).then(() => setError(null), e => setError(String(e)));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); };
  }, [visible, site]);

  useEffect(() => () => { void hideFeed(); }, []);

  /* Count time while it shows (not while the window is hidden in the tray). */
  useEffect(() => {
    if (!visible) return;
    const t = window.setInterval(() => { if (!document.hidden) setUsed(addUsed(TICK_MS)); }, TICK_MS);
    return () => window.clearInterval(t);
  }, [visible]);

  function pick(i: number) {
    if (i === site) return;
    setSite(i);
    void feedSite(i).catch(() => undefined);
  }

  if (!feedSupported()) {
    return <div className="feed"><p className="feed-msg">The Feed works in the Quipu app on Windows for now. The phone version is next.</p></div>;
  }
  return (
    <div className="feed">
      {/* Same row as the Home | AI | Feed switch: the app on the left, the time and Save on the right. */}
      <div className="seg glass feed-seg" role="tablist" aria-label="App">
        {SITES.map((n, i) => <button key={n} role="tab" aria-selected={site === i} className={cx(site === i && "on")} onClick={() => pick(i)}>{n}</button>)}
      </div>
      <div className="feed-right">
        <span className="feed-time">{done ? "Done for today" : left(used)}</span>
        {done ? null : <button className="feed-save glass" onClick={() => void saveFromFeed().catch(() => undefined)} title="Save the video on screen for someone (S)">
          <Icon n="star" c="s18" />Save for…</button>}
      </div>
      {done ? (
        <div className="feed-msg"><b>That's your 15 minutes for today.</b><span>The feed opens again tomorrow. Your saved videos are waiting in each person's chat.</span></div>
      ) : (
        <div className="feed-box" ref={box}>
          <p className="feed-msg">{error ? `The feed couldn't open: ${error}` : covered ? "" : `Opening ${SITES[site]}… Sign in once with your own account. Tip: use the QR code, Google sign-in does not work here.`}</p>
        </div>
      )}
    </div>
  );
}
