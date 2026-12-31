/* Forward: pick one or more chats and send them a copy of the message. */
import { useState } from "react";
import { forwardTo } from "../state/msgActions";
import { chatById } from "../state/selectors";
import { useStore } from "../state/store";
import { previewLine } from "./format";
import { PeopleList } from "./PeopleList";

const MAX_TARGETS = 10;

export function ForwardSheet({ from, msgId }: { from: string; msgId: string }) {
  const s = useStore();
  const [picked, setPicked] = useState<string[]>([]);
  const m = chatById(s, from)?.msgs.find(x => x.id === msgId);
  if (!m) return <><h3>Forward</h3><p className="sd">That message isn't loaded any more.</p></>;

  const full = picked.length >= MAX_TARGETS;
  const flip = (id: string) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : full ? p : [...p, id]));
  const label = picked.length === 0 ? "Pick a chat"
    : picked.length === 1 ? `Send to ${chatById(s, picked[0])?.name ?? "1 chat"}` : `Send to ${picked.length} chats`;

  return (
    <PeopleList title="Forward to" sub={full ? `Up to ${MAX_TARGETS} chats at once` : picked.length ? `${picked.length} chosen` : undefined} chats={s.chats} picked={picked} onPick={flip}
      footer={<button className="done lssave" onClick={() => void forwardTo(msgId, picked)} disabled={!picked.length}>{label}</button>}>
      <p className="sd fwd-what">{previewLine(m) || "Message"}</p>
    </PeopleList>
  );
}
