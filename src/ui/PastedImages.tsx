/* Images pasted into the message field, waiting above it. They go out when the owner presses Send, never before. */
import { useEffect, useState } from "react";
import { Icon } from "./Icons";

function Thumb({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className="pasted-i">
      {src ? <img src={src} alt="Pasted image" /> : null}
      <button type="button" onClick={onRemove} aria-label="Remove image"><Icon n="close" c="s14" /></button>
    </div>
  );
}

export function PastedImages({ files, onRemove }: { files: File[]; onRemove: (f: File) => void }) {
  if (!files.length) return null;
  return <div className="pasted glass" role="group" aria-label="Images to send">{files.map((f, i) => <Thumb key={`${i}${f.name}${f.lastModified}`} file={f} onRemove={() => onRemove(f)} />)}</div>;
}
