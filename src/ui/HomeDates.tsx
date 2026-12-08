/* Home > Coming up: one row per remembered date. The row opens the chat; × forgets the date. */
import { openChat } from "../state/actions";
import { dayLabel, removeDate } from "../state/dateActions";
import { chatById } from "../state/selectors";
import { useStore } from "../state/store";
import type { DateNote } from "../core/types";
import { Avatar } from "./Avatar";
import { Icon } from "./Icons";

export function DateRow({ d }: { d: DateNote }) {
  const c = chatById(useStore(), d.chat);
  if (!c) return null;
  return (
    <div className="hr"><Avatar c={c} cls="xs" />
      <button className="hr-t" onClick={() => openChat(c.id)} title={d.quote}>
        <span className="a"><b>{c.name}</b> {d.what}</span>
        <span className="b wt">{dayLabel(d)}</span>
      </button>
      <button className="ib nr-x" onClick={() => void removeDate(d.id)} aria-label={`Forget ${d.what}`}><Icon n="close" c="s18" /></button>
    </div>
  );
}
