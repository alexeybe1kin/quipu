/* Show typing: the other person sees "typing…" for a while, with no message. Steady, or starting and
   stopping the way someone does who writes, deletes and writes again. */
import { useEffect, useState } from "react";
import { useStore } from "../state/store";
import type { ChatView } from "../state/store";
import { SHOW_SECS, durLabel, loadShow, startShow, stopShow, useShow } from "../state/typing";
import { SRow, Toggle } from "./SRow";

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export function TypingSheet({ c }: { c: ChatView }) {
  const { modes } = useStore();
  const until = useShow(c.id);
  const [rewrite, setRewrite] = useState(true);
  useEffect(() => { void loadShow(c.id); }, [c.id]);
  if (until) return (
    <>
      <h3>Showing typing</h3><p className="sd">{c.name} sees “typing…” until {clock(until)}. No message is sent.</p>
      <SRow icon="ban" t="Stop now" onClick={() => void stopShow(c.id)} />
    </>
  );
  return (
    <>
      <h3>Show typing</h3>
      <p className="sd">{c.name} sees “typing…” for as long as you pick. No message is sent.{modes.offline ? " This works while you appear offline too." : ""}</p>
      {SHOW_SECS.map(n => <SRow key={n} icon="pencil" t={durLabel(n)} onClick={() => void startShow(c.id, c.name, { secs: n, rewrite })} />)}
      <SRow icon="reply" t="Start and stop" d="Pauses in between, like deleting and writing again" onClick={() => setRewrite(!rewrite)} right={<Toggle on={rewrite} />} />
    </>
  );
}
