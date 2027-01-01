/* A person's round photo (or a glyph) with the app badge, and the warm live ring during an emergency. */
import { useState } from "react";
import type { Platform } from "../core/types";
import { cx, isEm } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Icon, Pfb } from "./Icons";

const TINTS = 6;
/** Stands in for a missing photo: a person or group glyph, in a tint that stays the same for this id. */
export function Blank({ id, group }: { id: string; group?: boolean }) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return <span className={`blank t${h % TINTS}`}><Icon n={group ? "people" : "person"} /></span>;
}

/** The owner's own photo from their profile, or their initial on a plain circle when there is none. */
export function MyPhoto({ cls = "" }: { cls?: string }) {
  const { me } = useStore();
  if (me.photo) return <img className={cls} src={me.photo} alt="" />;
  return <span className={cx(cls, "myph")} aria-hidden="true">{(me.name.trim()[0] || "Y").toUpperCase()}</span>;
}

export function Avatar({ c, cls = "", pf, ring = true }: { c: ChatView; cls?: string; pf?: Platform; ring?: boolean }) {
  const s = useStore();
  const [broken, setBroken] = useState(false);
  /* A photo that fails to load falls back to the glyph. */
  const face = c.photo && !broken ? <img src={c.photo} alt="" loading="lazy" onError={() => setBroken(true)} /> : <Blank id={c.id} group={c.group} />;
  return <span className={cx("av", cls, ring && isEm(c, s) && "ring")}>{face}<Pfb pf={pf || c.pf} /></span>;
}
