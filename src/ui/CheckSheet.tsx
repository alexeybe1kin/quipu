/* Scam check: the card in a new person's chat and the sheet with the score, the signs and where their photo appears. */
import { openSheet } from "../state/actions";
import { runCheck, useCheck } from "../state/checkActions";
import type { CheckView } from "../state/checkActions";
import type { ChatView } from "../state/store";
import type { ScamCheck } from "../core/types";
import { cx } from "../state/selectors";
import { Icon } from "./Icons";
import { TrustPicker } from "./TrustPicker";

const LEVEL = { low: "Low scam risk", mid: "Some scam signs", high: "Likely a scam" } as const;

function headline(c: ScamCheck, name: string): string {
  if (c.level === "high") return `${name} is likely a scam`;
  if (c.level === "mid") return `Some scam signs from ${name}`;
  return `No scam signs from ${name}`;
}

function photoNote(c: ScamCheck, canSearch: boolean): string | null {
  if (c.photo === "none") return "They have no profile photo.";
  if (c.photo === "nokey") return canSearch ? "Their photo wasn't searched yet. Check again." : "Photo not searched: add a Google Cloud Vision key (QUIPU_VISION_KEY) to the server's .env.";
  if (c.photo === "failed") return "The photo search failed. Check again in a minute.";
  if (!c.sources.length) return "Their photo wasn't found anywhere else online.";
  return null;
}

/** In the chat: shown for a new person, or once a check has been run. */
export function CheckCard({ c }: { c: ChatView }) {
  const trusted = c.trust === "trusted";
  const v = useCheck(c.id, !c.group && !trusted);
  if (c.group || trusted || !v || (!v.new && !v.check && !v.running)) return null;
  if (!v.check) return (
    <div className="sys"><b>{v.running ? `Checking ${c.name}…` : `${c.name} is new`}</b>
      <div className="d">{v.error ?? "Searching the web for their photo and reading their first messages for scam signs"}</div>
      {v.error ? <div className="row"><button onClick={() => void runCheck(c.id)}>Try again</button></div> : null}</div>
  );
  const k = v.check;
  return (
    <div className={cx("sys ck", `lv-${k.level}`)}><b>{headline(k, c.name)}</b>
      <div className="d">Scam risk {k.score}/100{k.signs[0] ? ` · ${k.signs[0].t}` : ""}</div>
      <div className="row"><button className="w" onClick={() => openSheet("check", c.id)}>See why</button>
        {k.level === "high" ? <button onClick={() => openSheet("block", c.id)}>Block</button> : null}</div></div>
  );
}

function Result({ v }: { v: CheckView }) {
  const k = v.check!;
  const note = photoNote(k, v.canSearch);
  return (
    <>
      <div className={cx("ck-score", `lv-${k.level}`)}><b>{k.score}</b><span>/100</span><em>{LEVEL[k.level]}</em></div>
      {k.ai ? <p className="sd ck-ai"><Icon n="ai" c="s16" />Read by AI</p> : null}
      <p className="sd">Signs, not proof. A photo online can also be their own public profile.</p>
      <div className="sec">Warning signs</div>
      {k.signs.length ? k.signs.map(s => (
        <div key={s.t} className="ck-sign"><div><b>{s.t}</b><span>{s.d}</span></div><i>+{s.w}</i></div>
      )) : <p className="sd">None found.</p>}
      <div className="sec">Where their photo appears</div>
      {note ? <p className="sd">{note}</p> : null}
      {k.sources.map(s => (
        <a key={s.url} className="ck-src" href={s.url} target="_blank" rel="noopener noreferrer">
          <div><b>{s.site}</b><span>{s.title || s.url}</span></div><i>{s.full ? "Same photo" : "Similar"}</i></a>
      ))}
      {k.guess || k.entities.length ? <p className="sd">Google sees: {[k.guess, ...k.entities].filter(Boolean).join(", ")}</p> : null}
    </>
  );
}

export function CheckSheet({ c }: { c: ChatView }) {
  const v = useCheck(c.id);
  return (
    <>
      <h3>Scam check</h3>
      {!v ? <p className="sd">Loading…</p>
        : v.check ? <Result v={v} />
        : <p className="sd">{v.running ? `Checking ${c.name}'s photo and messages…` : `${c.name} hasn't been checked yet.`}</p>}
      {v?.error ? <p className="hint">{v.error}</p> : null}
      <button className="done" disabled={!v || v.running} onClick={() => void runCheck(c.id)}>
        <Icon n="shield" c="s18" />{v?.running ? "Checking…" : v?.check ? "Check again" : "Check now"}</button>
      <div className="sec">Do you trust {c.name}?</div>
      <TrustPicker c={c} />
    </>
  );
}
