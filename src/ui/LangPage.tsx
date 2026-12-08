/* Settings > Translation (page body): the language to translate into, other languages you read, and the two
   switches (translate what arrives by itself; offer to translate what you write). */
import { LANGS, langName, setLangPrefs, useLang } from "../state/lang";
import { cx } from "../state/selectors";
import { SRow, Toggle } from "./SRow";
import "../styles/lang.css";

export function LangPage() {
  const p = useLang();
  const flipRead = (code: string) =>
    setLangPrefs({ read: p.read.includes(code) ? p.read.filter(c => c !== code) : [...p.read, code] });
  return (
    <>
      <div className="grp">
        <h4 id="lg-to">Translate into</h4>
        <div className="lgs-pick" role="radiogroup" aria-labelledby="lg-to">
          {LANGS.map(l => (
            <button key={l.code} role="radio" aria-checked={p.to === l.code} className={cx(p.to === l.code && "on")}
              onClick={() => setLangPrefs({ to: l.code })}>{l.name}</button>
          ))}
        </div>
      </div>
      <div className="grp">
        <h4 id="lg-read">I also read</h4>
        <div className="lgs-pick" role="group" aria-labelledby="lg-read">
          {LANGS.filter(l => l.code !== p.to).map(l => (
            <button key={l.code} aria-pressed={p.read.includes(l.code)} className={cx(p.read.includes(l.code) && "on")}
              onClick={() => flipRead(l.code)}>{l.name}</button>
          ))}
        </div>
        <p className="emnote">Messages in any other language get a Translate button.</p>
      </div>
      <div className="grp">
        <SRow icon="globe" t="Translate automatically" d={`Messages in other languages open in ${langName(p.to)}. One tap shows the original`}
          onClick={() => setLangPrefs({ auto: !p.auto })} right={<Toggle on={p.auto} />} />
        <SRow icon="pencil" t="Offer to translate what I write" d="A button above the message field puts your text into their language. Nothing is sent until you press Send"
          onClick={() => setLangPrefs({ mine: !p.mine })} right={<Toggle on={p.mine} />} />
      </div>
      <p className="emnote">Translation is done by the AI model in Settings &gt; AI. The text of the message is sent to that model.</p>
    </>
  );
}
