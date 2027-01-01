/* What a message carries: photo (opens the viewer), video, voice/audio player, file link or sticker. */
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { Heard, Media } from "../core/types";
import { openViewer } from "../state/msgActions";
import { humanSize, safeUrl } from "./format";
import { Icon } from "./Icons";
import { VideoPlayer } from "./VideoPlayer";
import { VoicePlayer } from "./VoicePlayer";

/** Aspect ratio from the server's size, so the bubble keeps its shape before the picture loads. */
const ratio = (m: Media): CSSProperties | undefined => (m.w && m.h ? { aspectRatio: `${m.w} / ${m.h}` } : undefined);

function Picture({ m, alt }: { m: Media; alt: string }) {
  const [broken, setBroken] = useState(false);
  const src = m.thumb || m.src;
  if (broken || !src) return <span className="mm-miss">Photo didn't load</span>;
  return <img src={src} alt={alt} loading="lazy" decoding="async" width={m.w} height={m.h} onError={() => setBroken(true)} />;
}

/** `over` is the time line drawn on the media corner when there is no caption; `from` is the message it belongs to;
    `canRead`: a recording gets the arrow that opens its `words`. */
export function MediaView({ m, me, over, from, canRead, words }: { m: Media; me?: boolean; canRead?: boolean; words?: Heard; over?: ReactNode; from?: { chatId: string; msgId: string } }) {
  if (m.kind === "voice" || m.kind === "audio") return <VoicePlayer m={m} me={me} msg={canRead && from ? { ...from, words } : undefined} />;
  if (m.kind === "image") return (
    <div className="mm" style={ratio(m)}>
      <button className="mm-open" onClick={() => openViewer(m, from)} aria-label="Open photo"><Picture m={m} alt="Photo" /></button>
      {over}
    </div>
  );
  if (m.kind === "sticker") return (
    <div className="mm stk" style={ratio(m)}><Picture m={m} alt="Sticker" />{over}</div>
  );
  if (m.kind === "gif") return (
    <div className="mm" style={ratio(m)}>
      <video autoPlay loop muted playsInline preload="auto" poster={m.thumb || undefined} src={m.src || undefined} aria-label="GIF" />
      <span className="mm-dur">GIF</span>
      {over}
    </div>
  );
  if (m.kind === "video") return <VideoPlayer src={m.src || undefined} poster={m.thumb || undefined} dur={m.dur} style={ratio(m)} over={over} onFull={() => openViewer(m, from)} />;
  const link = safeUrl(m.src) || m.src.startsWith("data:"); // data: = a file the app already holds
  const body = (
    <>
      <span className="mf-ic"><Icon n="file" /></span>
      <span className="mf-t"><span className="mf-n" dir="auto">{m.name || "File"}</span><span className="mf-s">{humanSize(m.size)}</span></span>
    </>
  );
  return link
    ? <a className="mf" href={m.src} target="_blank" rel="noopener noreferrer" download={m.name} aria-label={`Open file ${m.name || ""}`}>{body}</a>
    : <div className="mf">{body}</div>;
}
