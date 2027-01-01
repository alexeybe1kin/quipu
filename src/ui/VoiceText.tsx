/* A recording's words: the arrow on the player opens them, at once when the server has
   written them out already (it does so as messages arrive), else they appear while it is listening.
   The language is worked out by itself; the buttons below set it right when it was heard wrong. */
import type { Heard } from "../core/types";
import { langName, useLang } from "../state/lang";
import { hearVoice, toggleVoiceText, useVoiceText } from "../state/voiceText";
import { Icon } from "./Icons";

const MAIN = ["he", "ru", "en"];

export function VoiceTextArrow({ chatId, msgId, words }: { chatId: string; msgId: string; words?: Heard }) {
  const open = useVoiceText(msgId)?.open ?? false;
  return (
    <button type="button" className="vp-txt press" aria-expanded={open} aria-label={open ? "Hide the text" : "Show as text"}
      onDoubleClick={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); toggleVoiceText(chatId, msgId, words); }}>
      <Icon n="chev" c="s16" />
    </button>
  );
}

export function VoiceText({ chatId, msgId }: { chatId: string; msgId: string }) {
  const v = useVoiceText(msgId);
  const prefs = useLang();
  if (!v?.open) return null;
  const langs = [...new Set([...MAIN, prefs.to, ...prefs.read, ...(v.lang ? [v.lang] : [])])];
  return (
    <div className="vtx" onDoubleClick={e => e.stopPropagation()}>
      {v.text ? <div className="tx" dir="auto">{v.text}</div> : null}
      <div className="vtx-s" role="status">
        {v.s === "busy" ? <>Listening<span className="vtx-dots" aria-hidden="true"><i /><i /><i /></span></>
          : v.s === "err" ? <>{v.why}<button type="button" className="del-show" onClick={() => hearVoice(chatId, msgId, v.as)}>Try again</button></>
            : v.text ? null : "No words in this one"}
      </div>
      {v.s === "busy" ? null : (
        <div className="vtx-l" role="group" aria-label="Spoken language">
          {langs.map(l => (
            <button type="button" key={l} className={l === v.lang ? "on" : ""} aria-pressed={l === v.lang}
              onClick={() => { if (l !== v.lang || v.s === "err") hearVoice(chatId, msgId, l); }}>{langName(l)}</button>
          ))}
        </div>
      )}
    </div>
  );
}
