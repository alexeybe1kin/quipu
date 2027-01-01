/* The pictures waiting above the message field: added from the keyboard, the camera or a file picker, or tapped in the
   attach panel, which reads the full file from the phone's gallery at that moment. */
import { useCallback, useRef, useState } from "react";
import { readShot } from "../core/gallery";
import type { Shot } from "../core/gallery";
import { toast } from "../state/actions";
import { MAX_AT_ONCE, MAX_FILE } from "../state/attachActions";
import { reason } from "../state/groupActions";
import type { Waiting } from "./PastedImages";

export function useWaiting() {
  const [items, setItems] = useState<Waiting[]>([]);
  const [reading, setReading] = useState<string[]>([]);
  const wanted = useRef(new Set<string>()); // being read and still wanted
  const add = useCallback((files: File[]) => setItems(old => [...old, ...files.map(file => ({ file }))]), []);
  const shots = items.flatMap(w => w.shot ?? []);

  async function toggle(s: Shot) {
    if (shots.includes(s.id)) { setItems(old => old.filter(w => w.shot !== s.id)); return; }
    if (wanted.current.delete(s.id)) { setReading([...wanted.current]); return; }
    if (items.length + wanted.current.size >= MAX_AT_ONCE) { toast(`Up to ${MAX_AT_ONCE} at once`); return; }
    if (s.size > MAX_FILE) { toast("A file must be under 64 MB"); return; }
    wanted.current.add(s.id);
    setReading([...wanted.current]);
    try {
      const file = await readShot(s);
      if (wanted.current.has(s.id)) setItems(old => [...old, { file, shot: s.id, thumb: s.thumb || undefined }]);
    } catch (e) { toast(reason(e, "Couldn't read that photo")); }
    wanted.current.delete(s.id);
    setReading([...wanted.current]);
  }
  return { items, setItems, add, shots, reading, toggle };
}
