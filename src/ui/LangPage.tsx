/* Settings > Translation (page body): the language to translate into, the other languages you read, and the two
   switches. Languages are picked from a list with a search field, as in a phone's own language settings. */
import { useState } from "react";
import { LANGS, langName, setLangPrefs, useLang } from "../state/lang";
import { Icon } from "./Icons";
import { Radio, SRow, Toggle } from "./SRow";
import "../styles/lang.css";

/** A searchable list of languages; `on` is ticked, `skip` is left out. */
export function LangList({ on, skip = [], onPick }: { on?: string; skip?: string[]; onPick: (code: string) => void }) {
  const [q, setQ] = useState("");
  const want = q.trim().toLowerCase();
  const list = LANGS.filter(l => !skip.includes(l.code) && l.name.toLowerCase().includes(want));
  return (
    <>
      <label className="srch lng-srch"><Icon n="search" c="s20" />
        <input placeholder="Search languages" aria-label="Search languages" value={q} onChange={e => setQ(e.target.value)} /></label>
      <div className="grp lng-list" role="listbox" aria-label="Languages">
        {list.map(l => (
          <button key={l.code} role="option" aria-selected={on === l.code} className="lng-row" onClick={() => onPick(l.code)}>
            <span>{l.name}</span><Radio on={on === l.code} />
          </button>
        ))}
        {list.length ? null : <p className="emnote">No language with that name</p>}
      </div>
    </>
  );
}

export function LangPage() {
  const p = useLang();
  const [pick, setPick] = useState<"to" | "read" | null>(null);

  if (pick) {
    const done = (code: string) => {
      setLangPrefs(pick === "to" ? { to: code } : { read: [...p.read, code] });
      setPick(null);
    };
    return (
      <>
        <button className="lng-back" onClick={() => setPick(null)}><Icon n="back" c="s18" />{pick === "to" ? "Translate into" : "Add a language you read"}</button>
        <LangList on={pick === "to" ? p.to : undefined} skip={pick === "read" ? [p.to, ...p.read] : []} onPick={done} />
      </>
    );
  }
  return (
    <>
      <div className="grp">
        <SRow icon="globe" t="Translate into" d="Messages are translated into this language" onClick={() => setPick("to")}
          right={<><span className="lng-val">{langName(p.to)}</span><Icon n="chev" c="s18 chev" /></>} />
      </div>
      <div className="grp">
        <h4>Languages I also read</h4>
        {p.read.map(code => (
          <div key={code} className="lng-row">
            <span>{langName(code)}</span>
            <button className="lng-x" aria-label={`Remove ${langName(code)}`} onClick={() => setLangPrefs({ read: p.read.filter(c => c !== code) })}><Icon n="close" c="s18" /></button>
          </div>
        ))}
        <SRow icon="plus" t="Add a language" onClick={() => setPick("read")} />
        <p className="emnote">Messages in these languages are left as they are. To translate any other, hold it (or right-click it) and pick Translate.</p>
      </div>
      <div className="grp">
        <SRow icon="globe" t="Translate automatically" d={`Messages in other languages open in ${langName(p.to)}. Hold a message and pick Original to see it as written`}
          onClick={() => setLangPrefs({ auto: !p.auto })} right={<Toggle on={p.auto} />} />
        <SRow icon="pencil" t="Offer to translate what I write" d="A button above the message field puts your text into their language. Nothing is sent until you press Send"
          onClick={() => setLangPrefs({ mine: !p.mine })} right={<Toggle on={p.mine} />} />
      </div>
      <p className="emnote">Translation is done by the AI model in Settings &gt; AI. The text of the message is sent to that model.</p>
    </>
  );
}
