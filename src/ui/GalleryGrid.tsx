/* The photos in the attach panel, four in a row. A tap picks one (a number shows the order), another tap takes it back. */
import { useEffect, useRef } from "react";
import type { Shot } from "../core/gallery";
import { allowGallery, moreShots } from "../state/gallery";
import type { GalleryView } from "../state/gallery";
import { cx } from "../state/selectors";
import { clock } from "./format";
import { Icon } from "./Icons";

function Cell({ s, nth, busy, onTap }: { s: Shot; nth: number; busy: boolean; onTap: () => void }) {
  return (
    <button className={cx("gg-c", nth > 0 && "on")} onClick={onTap} aria-pressed={nth > 0} aria-busy={busy} aria-label={`${s.video ? "Video" : "Photo"} ${s.name}`}>
      {s.thumb ? <img src={s.thumb} alt="" draggable={false} /> : <Icon n="image" />}
      {s.video ? <span className="gg-v"><Icon n="play" c="s14" />{s.dur ? clock(s.dur) : null}</span> : null}
      {nth > 0 ? <span className="gg-n">{nth}</span> : null}
    </button>
  );
}

export function GalleryGrid({ g, picked, reading, onShot }: { g: GalleryView; picked: string[]; reading: string[]; onShot: (s: Shot) => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { // the next page loads before the end comes into sight
    const el = end.current;
    if (!el || !g.more) return;
    const io = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) void moreShots(); }, { root: el.closest(".as-scroll"), rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [g.more, g.shots.length]);

  if (g.access === "no") return (
    <div className="gg-ask">
      <p>{g.refused ? "Photos are off for Quipu. If Android doesn't ask again, turn them on in the phone's Settings > Apps > Quipu > Permissions." : "See your recent photos here and pick them with one tap."}</p>
      <button className="mini" onClick={() => void allowGallery()}>Allow photos</button>
    </div>
  );
  if (g.failed && !g.shots.length) return <div className="gg-ask"><p>Couldn't read the phone's photos. Gallery above still works.</p></div>;
  return (
    <>
      {g.access === "some" ? <div className="gg-some"><span>Quipu sees only the photos you chose</span><button className="mini" onClick={() => void allowGallery()}>Change</button></div> : null}
      <div className="gg">{g.shots.map(s => <Cell key={s.id} s={s} nth={picked.indexOf(s.id) + 1} busy={reading.includes(s.id)} onTap={() => onShot(s)} />)}</div>
      <div ref={end} />
    </>
  );
}
