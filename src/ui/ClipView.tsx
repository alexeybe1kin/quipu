/* A TikTok or Instagram video inside a message: nothing is fetched until the owner taps "Watch here";
   then the home server gets the video once and the bubble plays it with its caption, counts and top comments. */
import { useState } from "react";
import type { SyntheticEvent } from "react";
import type { Clip } from "../core/types";
import { connectError } from "../state/connect";
import { loadClip } from "../state/clips";
import { Icon, Logo, Pfb } from "./Icons";
import { Linked } from "./BubbleParts";
import { VideoPlayer } from "./VideoPlayer";

const count = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const n = (v?: number) => (v === undefined ? null : count.format(v));
const stop = (e: SyntheticEvent) => e.stopPropagation(); // keep taps, holds and double-taps off the bubble

const siteOf = (url: string) => (url.includes("tiktok.com") ? "TikTok" : "Instagram");
const kindOf = (url: string) => (url.includes("tiktok.com") ? "video" : url.includes("/reel") ? "reel" : "post");

/** The message text without the clip's link (however it is written: a trailing slash, a ?query), which the
 *  bubble shows as a source line or a Watch button instead. */
export function withoutLink(t: string, url: string): string {
  const bare = url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
  const esc = bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return t.replace(new RegExp(`https?://(www\\.)?${esc}([/?#]\\S*)?`, "gi"), "").trim();
}

/** On the corner of a video the app already sent: which app it is from. A tap opens it there. */
export function ClipSource({ url }: { url: string }) {
  const site = siteOf(url);
  const kind = kindOf(url);
  return (
    <a className="clipsrc" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open this ${kind} on ${site}`} title={`Open on ${site}`}
      onClick={stop} onPointerDown={stop} onDoubleClick={stop}>
      <Pfb pf={site === "TikTok" ? "tt" : "ig"} size={18} />{site === "TikTok" ? "TikTok" : kind === "reel" ? "Reel" : "Post"}
    </a>
  );
}

type St ={ s: "idle" } | { s: "loading" } | { s: "error"; msg: string } | { s: "ready"; clip: Clip };

export function ClipView({ url, onOpen }: { url: string; onOpen: (open: boolean) => void }) {
  const [st, setSt] = useState<St>({ s: "idle" });
  function start() {
    setSt({ s: "loading" });
    onOpen(true);
    loadClip(url).then(clip => setSt({ s: "ready", clip }), e => setSt({ s: "error", msg: connectError(e) }));
  }
  const site = siteOf(url);

  if (st.s === "idle") {
    return (
      <button type="button" className="clipgo press" onClick={e => { stop(e); start(); }} onPointerDown={stop} onDoubleClick={stop}>
        <Logo pf={site === "TikTok" ? "tt" : "ig"} cls="clipsrc-l" /><span className="clipgo-t">Watch {site} {kindOf(url)}</span><Icon n="play" c="s16" />
      </button>
    );
  }
  if (st.s === "loading") return <div className="clipst" role="status">Getting the video from {site}…</div>;
  if (st.s === "error") {
    return (
      <div className="clipst" role="alert">
        {st.msg}
        <span className="clipst-a">
          <button type="button" className="mini press" onClick={e => { stop(e); start(); }}>Try again</button>
          <a className="mini press" href={url} target="_blank" rel="noopener noreferrer" onClick={stop}>Open {site}</a>
        </span>
      </div>
    );
  }
  const c = st.clip;
  const stats = [n(c.likes) && `${n(c.likes)} likes`, n(c.commentCount) && `${n(c.commentCount)} comments`, n(c.views) && `${n(c.views)} views`]
    .filter(Boolean).join(" · ");
  return (
    <div className="clip" onClick={stop} onPointerDown={stop} onDoubleClick={stop}>
      <VideoPlayer src={c.video} autoPlay />
      <div className="clip-i">
        {c.author ? <div className="clip-a" dir="auto">{c.author}</div> : null}
        {c.text ? <details className="clip-t"><summary dir="auto">{c.text}</summary><div dir="auto"><Linked t={c.text} /></div></details> : null}
        {stats ? <div className="clip-n">{stats}</div> : null}
        {c.comments.length ? (
          <details className="clip-c">
            <summary>Top comments</summary>
            <ul>{c.comments.map((k, i) => (
              <li key={i}><b dir="auto">{k.who}</b> <span dir="auto">{k.t}</span>{k.likes ? <small> · {n(k.likes)} likes</small> : null}</li>
            ))}</ul>
          </details>
        ) : null}
      </div>
      <button type="button" className="mini press clip-x" onClick={() => { setSt({ s: "idle" }); onOpen(false); }}>Close video</button>
    </div>
  );
}
