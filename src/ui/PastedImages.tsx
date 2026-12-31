/* Pictures and videos for the message being written: pasted, taken, or picked in the attach panel. They wait above the
   field and go out when the owner presses Send, never before. */
import { useEffect, useState } from "react";
import { Icon } from "./Icons";

/** `shot`: which photo of the attach panel it is, so the panel can show it as picked. */
export interface Waiting { file: File; shot?: string; thumb?: string }

function Thumb({ w, onRemove }: { w: Waiting; onRemove: () => void }) {
  const [src, setSrc] = useState(w.thumb ?? "");
  const video = w.file.type.startsWith("video/");
  useEffect(() => {
    if (w.thumb) return;
    const url = URL.createObjectURL(w.file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [w]);
  return (
    <div className="pasted-i">
      {!src ? null : video && !w.thumb ? <video src={src} muted playsInline preload="metadata" aria-label="Video to send" /> : <img src={src} alt={video ? "Video to send" : "Picture to send"} />}
      <button type="button" onClick={onRemove} aria-label={video ? "Remove video" : "Remove picture"}><Icon n="close" c="s14" /></button>
    </div>
  );
}

export function PastedImages({ items, onRemove }: { items: Waiting[]; onRemove: (w: Waiting) => void }) {
  if (!items.length) return null;
  return <div className="pasted glass" role="group" aria-label="Pictures and videos to send">{items.map((w, i) => <Thumb key={w.shot ?? `${i}${w.file.name}${w.file.lastModified}`} w={w} onRemove={() => onRemove(w)} />)}</div>;
}
