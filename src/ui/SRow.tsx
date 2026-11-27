/* Settings-style row (icon square, title, description, control on the right), radio tick and toggle. */
import type { ReactNode } from "react";
import { cx } from "../state/selectors";
import { Icon } from "./Icons";
import type { IconName } from "./Icons";

interface SRowProps { icon: IconName; t: ReactNode; d?: ReactNode; onClick?: () => void; right?: ReactNode; cls?: string }

/** A button when it has an action, a plain row otherwise. */
export function SRow({ icon, t, d, onClick, right, cls }: SRowProps) {
  const body = <><span className="sq"><Icon n={icon} /></span><span><div className="t">{t}</div>{d ? <div className="d">{d}</div> : null}</span>{right}</>;
  return onClick
    ? <button className={cx("srow", cls)} onClick={onClick}>{body}</button>
    : <div className={cx("srow", cls)}>{body}</div>;
}

export const Radio = ({ on }: { on: boolean }) => (on ? <span className="ck"><Icon n="check" c="s20" /></span> : null);
export const Toggle = ({ on }: { on: boolean }) => <span className={cx("tg", on && "on")} />;
