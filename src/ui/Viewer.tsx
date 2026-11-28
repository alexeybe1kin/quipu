/* Full-screen photo viewer: the full-size `src` over a dark scrim. Tap anywhere or Esc closes it. */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { closeViewer } from "../state/msgActions";
import { useStore } from "../state/store";
import { Icon } from "./Icons";

export function Viewer() {
  const v = useStore().viewer;
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (v) close.current?.focus({ preventScroll: true }); }, [v]);
  if (!v) return null;
  const src = v.src || v.thumb;
  return createPortal(
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Photo" onClick={closeViewer}>
      <button ref={close} className="gc glass vw-x" onClick={closeViewer} aria-label="Close photo"><Icon n="close" /></button>
      {src ? <img src={src} alt="Photo" /> : <span className="mm-miss">Photo didn't load</span>}
    </div>,
    document.getElementById("layer") ?? document.body,
  );
}
