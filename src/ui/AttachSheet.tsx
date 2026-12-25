/* Phones: the panel behind the paperclip. It takes the keyboard's place at the keyboard's height, so the message box
   does not move, with the ways to attach on top and recent photos below. Dragged up it becomes the whole gallery:
   the buttons fade into a bar with the album's name. Dragged down, Back or the paperclip closes it. */
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { ChangeEvent, Ref } from "react";
import type { Shot } from "../core/gallery";
import { loadAlbums, openGallery, pickAlbum, useGallery } from "../state/gallery";
import { cx } from "../state/selectors";
import type { ChatView } from "../state/store";
import "../styles/picker.css";
import "../styles/attach.css";
import { KINDS, NO_POLLS } from "./AttachMenu";
import type { Kind } from "./AttachMenu";
import { GalleryGrid } from "./GalleryGrid";
import { Icon } from "./Icons";
import { keyboardHeight } from "./keyboardSpace";
import { USUAL, useKeyboardSheet } from "./useKeyboardSheet";

export interface AttachHandle { dismiss: () => void }
interface Props {
  c: ChatView;
  ref: Ref<AttachHandle>;
  /** The panel is gone. */
  close: () => void;
  onPoll: () => void;
  onFiles: (k: Kind["k"], files: File[]) => void;
  picked: string[];
  reading: string[];
  onShot: (s: Shot) => void;
}

export function AttachSheet({ c, ref, close, onPoll, onFiles, picked, reading, onShot }: Props) {
  const g = useGallery();
  const [albums, setAlbums] = useState(false);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const sheet = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null), opts = useRef<HTMLDivElement>(null);
  const after = useRef<(() => void) | null>(null); // what to do once closed
  const photos = g.access !== "none";
  const grows = g.shots.length > 0;

  const motion = useKeyboardSheet({
    sheet, scroller, grows, start: photos,
    rest: pane => (photos ? Math.min(keyboardHeight() || USUAL, pane * 0.6) : (opts.current?.offsetHeight ?? 0) + 24),
    onStop: s => {
      if (s !== "full") setAlbums(false);
      if (s === "closed") { close(); after.current?.(); }
    },
  });
  useEffect(() => { void openGallery(); }, []);

  const go = (s: "closed" | "rest" | "full") => motion.current?.go(s);
  useImperativeHandle(ref, () => ({ dismiss: () => motion.current?.go("closed") }), [motion]);

  const chose = (k: Kind["k"]) => (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length) { onFiles(k, files); go("closed"); }
  };
  const openAlbums = () => { setAlbums(o => !o); void loadAlbums(); };
  const album = (a: typeof g.album) => { setAlbums(false); if (motion.current) motion.current.at = motion.current.full; pickAlbum(a); };

  return (
    <div className="asheet" ref={sheet} role="dialog" aria-label="Attach">
      <div className="as-top" ref={opts}>
        <span className="as-grab" aria-hidden="true" />
        <div className="as-opts">
          {KINDS.map(k => (
            <button key={k.k} onClick={() => inputs.current[k.k]?.click()}>
              <span style={{ color: k.color }}><Icon n={k.icon} c="s20" /></span>{k.short ?? k.label}
              <input ref={el => { inputs.current[k.k] = el; }} type="file" hidden multiple={!k.capture} accept={k.accept || undefined}
                {...(k.capture ? { capture: "environment" as const } : {})} onChange={chose(k.k)} />
            </button>
          ))}
          {NO_POLLS.includes(c.cur || c.pf) ? null : (
            <button onClick={() => { after.current = onPoll; go("closed"); }}><span style={{ color: "#ffd60a" }}><Icon n="poll" c="s20" /></span>Poll</button>
          )}
        </div>
      </div>
      <div className="as-main">
        {photos ? (
          <div className="as-bar">
            <button className="ib" onClick={() => go("closed")} aria-label="Close"><Icon n="close" /></button>
            <button className="as-name" onClick={openAlbums} aria-expanded={albums} aria-haspopup="listbox"><span>{g.album?.name ?? "Recents"}</span><Icon n="chev" c="s18" /></button>
            <button className="ib" onClick={() => inputs.current.media?.click()} aria-label="Open the phone's gallery"><Icon n="folder" /></button>
          </div>
        ) : null}
        <div className="as-scroll" ref={scroller}>{photos ? <GalleryGrid g={g} picked={picked} reading={reading} onShot={onShot} /> : null}</div>
        {albums ? (
          <div className="as-albums" data-own-scroll role="listbox" aria-label="Albums">
            <button role="option" aria-selected={!g.album} className={cx(!g.album && "on")} onClick={() => album(null)}><span>Recents</span></button>
            {g.albums.map(a => (
              <button key={a.id} role="option" aria-selected={g.album?.id === a.id} className={cx(g.album?.id === a.id && "on")} onClick={() => album(a)}><span dir="auto">{a.name}</span><i>{a.count}</i></button>
            ))}
          </div>
        ) : null}
        {picked.length ? <button className="as-done" onClick={() => go("rest")}>Add {picked.length} to the message</button> : null}
      </div>
    </div>
  );
}
