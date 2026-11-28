/* A person's round photo (or initial) with the app badge, and the warm live ring during an emergency. */
import { useState } from "react";
import type { Platform } from "../core/types";
import { cx, isEm } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Pfb } from "./Icons";

/** The owner's own photo from their profile, or their initial on a plain circle when there is none. */
export function MyPhoto({ cls = "" }: { cls?: string }) {
  const { me } = useStore();
  if (me.photo) return <img className={cls} src={me.photo} alt="" />;
  return <span className={cx(cls, "myph")} aria-hidden="true">{(me.name.trim()[0] || "Y").toUpperCase()}</span>;
}

export function Avatar({ c, cls = "", pf, ring = true }: { c: ChatView; cls?: string; pf?: Platform; ring?: boolean }) {
  const s = useStore();
  const [broken, setBroken] = useState(false);
  /* A photo that fails to load falls back to the initial. */
  const face = c.photo && !broken ? <img src={c.photo} alt="" loading="lazy" onError={() => setBroken(true)} /> : c.name[0];
  return <span className={cx("av", cls, ring && isEm(c, s) && "ring")}>{face}<Pfb pf={pf || c.pf} /></span>;
}
