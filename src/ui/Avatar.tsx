/* A person's round photo (or initial) with the app badge, and the warm live ring during an emergency. */
import { useState } from "react";
import type { Platform } from "../core/types";
import { cx, isEm } from "../state/selectors";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { Pfb } from "./Icons";

/** The owner's own photo (the contract has no owner profile yet). */
export const ME = "https://randomuser.me/api/portraits/men/86.jpg";

export function Avatar({ c, cls = "", pf, ring = true }: { c: ChatView; cls?: string; pf?: Platform; ring?: boolean }) {
  const s = useStore();
  const [broken, setBroken] = useState(false);
  /* Like the mock: a photo that fails to load is dropped, leaving the plain circle. */
  const face = c.photo ? (broken ? null : <img src={c.photo} alt="" loading="lazy" onError={() => setBroken(true)} />) : c.name[0];
  return <span className={cx("av", cls, ring && isEm(c, s) && "ring")}>{face}<Pfb pf={pf || c.pf} /></span>;
}
