/* Under a voice message: "Show text" writes out what is said in it. */
import { chatLang } from "../state/lang";
import type { ChatView, MsgView } from "../state/store";
import { requestVoiceText, useVoiceText } from "../state/voiceText";

export function VoiceTextRow({ c, m }: { c: ChatView; m: MsgView }) {
  const v = useVoiceText(m.id);
  const ask = () => requestVoiceText(c.id, m.id, chatLang(c) ?? undefined);
  if (v?.s === "ok") return <div className="tx vtx" dir="auto">{v.text}</div>;
  return (
    <div className="vtx-row">
      <button type="button" className="del-show" disabled={v?.s === "busy"} onDoubleClick={e => e.stopPropagation()}
        onClick={e => { e.stopPropagation(); ask(); }}>{v?.s === "busy" ? "Writing it out…" : v?.s === "err" ? "Try again" : "Show text"}</button>
      {v?.s === "err" ? <span className="vtx-err">{v.why}</span> : null}
    </div>
  );
}
