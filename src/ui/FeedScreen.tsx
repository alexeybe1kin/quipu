/* Feed (third tab of the right pane; on phones a screen of its own from the bottom bar): TikTok or Instagram, signed in by you, with the clutter hidden
   and a "Save for…" button on each video. You pick how long today; Pause stops the clock and covers the feed;
   when the time is used up the feed is closed until tomorrow. */
import { useEffect, useRef, useState } from "react";
import { closeSheet, goBase } from "../state/actions";
import { FEED_CHOICES_MIN, addUsed, feedBack, feedSite, feedSupported, hideFeed, lastLimitMin, limitToday, saveFromFeed, setFeedSite, setLimitToday, showFeed, usedToday } from "../state/feed";
import { useLock } from "../state/lock";
import { Icon } from "./Icons";
import { getState, useStore } from "../state/store";
import { cx } from "../state/selectors";
import { useBack } from "./useBack";

const SITES = ["TikTok", "Instagram"] as const;
const TICK_MS = 1_000;
const MIN_MS = 60_000;

const left = (used: number, limit: number) => {
  const s = Math.max(0, Math.ceil((limit - used) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} left`;
};

/** "How long today?": the day's limit, picked before the feed opens (or changed while time is left). */
function LimitPicker({ used, now, onPick, onCancel }: { used: number; now: number | null; onPick: (min: number) => void; onCancel?: () => void }) {
  const [min, setMin] = useState(now ? now / MIN_MS : lastLimitMin());
  const spent = Math.ceil(used / MIN_MS);
  return (
    <div className="feed-msg feed-pick">
      <b>{now ? "Change today's limit" : "How long on the feed today?"}</b>
      <span>The clock runs only while the feed is on screen. When the time is used up, the feed stays closed until tomorrow and the limit can't be changed.</span>
      <div className="feed-mins" role="radiogroup" aria-label="Minutes today">
        {FEED_CHOICES_MIN.map(n => (
          <button key={n} type="button" role="radio" aria-checked={min === n} disabled={n <= spent && used > 0}
            className={cx(min === n && "on")} onClick={() => setMin(n)}>{n}<small>min</small></button>
        ))}
      </div>
      <div className="feed-acts">
        {onCancel ? <button type="button" className="mini" onClick={onCancel}>Cancel</button> : null}
        <button type="button" className="mini go" disabled={min <= spent && used > 0} onClick={() => onPick(min)}>{now ? "Set limit" : `Open the feed for ${min} min`}</button>
      </div>
    </div>
  );
}

export function FeedScreen() {
  const s = useStore();
  const box = useRef<HTMLDivElement>(null);
  const [site, setSite] = useState(feedSite);
  const [used, setUsed] = useState(usedToday);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(limitToday);
  const [paused, setPaused] = useState(false);
  const [picking, setPicking] = useState(false);
  const done = limit !== null && used >= limit;
  const locked = useLock().locked;
  const covered = !!s.sheet || !!s.msgMenu || locked; // a sheet, menu or the app lock on top: the native feed would hide it
  const open = limit !== null && !done && !paused && !picking;
  const visible = feedSupported() && open && !covered;

  /* Place the feed over the box, keep it there as the window changes, hide it when it should not show. */
  useEffect(() => {
    const el = box.current;
    if (!visible || !el) { void hideFeed(); return; }
    const place = () => {
      showFeed(el.getBoundingClientRect()).then(() => setError(null), e => setError(String(e)));
    };
    /* While the screen slides in, the box is not at its place yet: the feed appears when it is. */
    let gone = false;
    const sliding = document.getAnimations().filter(a => a.effect instanceof KeyframeEffect && a.effect.target?.contains(el));
    const ro = new ResizeObserver(place); // also calls once at the start
    void Promise.allSettled(sliding.map(a => a.finished)).then(() => { if (!gone) ro.observe(el); });
    window.addEventListener("resize", place);
    return () => { gone = true; ro.disconnect(); window.removeEventListener("resize", place); };
  }, [visible, site]);

  useEffect(() => () => { void hideFeed(); }, []);

  /* Count time while it shows (not while the window is hidden in the tray). */
  useEffect(() => {
    if (!visible) return;
    const t = window.setInterval(() => { if (!document.hidden) setUsed(addUsed(TICK_MS)); }, TICK_MS);
    return () => window.clearInterval(t);
  }, [visible]);

  function choose(min: number) {
    if (setLimitToday(min)) setLimit(limitToday());
    setPicking(false);
  }

  function pick(i: number) {
    if (i === site) return;
    setSite(i);
    setFeedSite(i);
  }

  if (!feedSupported()) {
    return <div className="feed"><p className="feed-msg">The Feed works in the Quipu app on Windows and Android.</p></div>;
  }
  return (
    <div className="feed">
      {/* Same row as the Home | AI | Feed switch: the app on the left, the time and Save on the right. */}
      <div className="seg glass feed-seg" role="tablist" aria-label="App">
        {SITES.map((n, i) => <button key={n} role="tab" aria-selected={site === i} className={cx(site === i && "on")} onClick={() => pick(i)}>{n}</button>)}
      </div>
      <div className="feed-right">
        {limit === null ? null : done ? <span className="feed-time">Done for today</span> : (
          <>
            <button type="button" className="feed-time" onClick={() => setPicking(true)} title="Change today's limit">{left(used, limit)}</button>
            <button type="button" className="feed-pause glass" onClick={() => setPaused(p => !p)} aria-pressed={paused}
              aria-label={paused ? "Resume" : "Pause"}
              title={paused ? "Resume: the clock runs again" : "Pause: the clock stops and the feed is covered"}>
              <Icon n={paused ? "play" : "pause"} c="s18" /><span>{paused ? "Resume" : "Pause"}</span></button>
          </>
        )}
        {open ? <button className="feed-save glass" onClick={() => void saveFromFeed()} aria-label="Save for…" title="Save the video on screen for someone (S)">
          <Icon n="star" c="s18" />Save for…</button> : null}
      </div>
      {limit === null ? <LimitPicker used={used} now={null} onPick={choose} />
        : done ? (
          <div className="feed-msg"><b>That's your {Math.round(limit / MIN_MS)} minutes for today.</b><span>The feed opens again tomorrow. Your saved videos are waiting in each person's chat.</span></div>
        ) : picking ? <LimitPicker used={used} now={limit} onPick={choose} onCancel={() => setPicking(false)} />
        : paused ? (
          <div className="feed-msg"><b>Paused</b><span>The clock is stopped with {left(used, limit)}.</span>
            <div className="feed-acts"><button type="button" className="mini go" onClick={() => setPaused(false)}>Resume</button></div></div>
        ) : (
          <div className="feed-box" ref={box}>
            <p className="feed-msg">{error ? `The feed couldn't open: ${error}` : covered ? "" : `Opening ${SITES[site]}… Sign in once with your own account. Tip: use the QR code, Google sign-in does not work here.`}</p>
          </div>
        )}
    </div>
  );
}

/** Phones: the feed as a whole screen. Back closes a sheet, then goes back inside the site, then leaves the feed. */
export function PhoneFeed() {
  useBack(() => {
    if (getState().sheet) closeSheet();
    else void feedBack().then(went => { if (!went) goBase(); });
    return true;
  });
  return <FeedScreen />;
}
