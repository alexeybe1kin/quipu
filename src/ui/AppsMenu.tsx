/* The Apps button beside the Inbox search: a menu with one switch per messenger app (which apps the Inbox shows). */
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { togglePf } from "../state/actions";
import { cx, pfsOf } from "../state/selectors";
import { useStore } from "../state/store";
import type { Platform } from "../core/types";
import { Icon, Logo, PF, PF_KEYS } from "./Icons";
import { LEAVE_MS, useLinger } from "./motion";

/** The colour a switch takes when its app is on (TikTok: its cyan-to-pink; its black tile is styled by `.pf-tt`). */
const ON: Record<Platform, string> = {
  wa: PF.wa.bg, ig: PF.ig.bg, tg: PF.tg.bg, mx: PF.mx.bg,
  tt: "linear-gradient(90deg,#25F4EE,#FE2C55)",
};

export function AppsMenu() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const pop = useLinger(open || null, LEAVE_MS);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", esc, true); };
  }, [open]);

  const inbox = s.chats.filter(c => !c.archived);
  const hidden = s.pfOff.length;
  const row = (pf: Platform) => {
    const on = !s.pfOff.includes(pf);
    const n = inbox.filter(c => c.unread && !c.muted && pfsOf(c).includes(pf)).length;
    return (
      <button key={pf} className={cx("am-row", `pf-${pf}`, on && "on")} role="switch" aria-checked={on} onClick={() => togglePf(pf)}
        style={{ "--on": ON[pf] } as CSSProperties} aria-label={`${PF[pf].name}${n ? `, ${n} unread` : ""}`}>
        <span className="am-lg"><Logo pf={pf} /></span>
        <span className="am-n">{PF[pf].name}</span>
        {n ? <small>{n}</small> : null}
        <span className="am-sw" aria-hidden="true"><i /></span>
      </button>
    );
  };
  return (
    <div className="am" ref={box}>
      <button className={cx("gc glass press", hidden > 0 && "am-some")} onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="true"
        aria-label={hidden ? `Apps, ${hidden} hidden` : "Apps"}><Icon n="grid" />{hidden ? <span className="am-dot" /> : null}</button>
      {pop.shown ? (
        <div className={cx("am-pop", pop.phase)} inert={pop.phase === "out"} role="group" aria-label="Apps shown in the Inbox">
          <p className="am-h">Show in Inbox</p>
          {PF_KEYS.map(row)}
        </div>
      ) : null}
    </div>
  );
}
