/* New poll (attach menu > Poll): a question, two to twelve options, and whether people may pick several.
   An empty option row is always waiting at the end; empty rows are not sent. */
import { useEffect, useRef, useState } from "react";
import { sendPoll } from "../state/attachActions";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";

const MAX_OPTIONS = 12;
const MAX_QUESTION = 255;
const MAX_OPTION = 100;

export function PollForm({ c, close }: { c: ChatView; close: () => void }) {
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState(["", ""]);
  const [multi, setMulti] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [close]);

  const filled = opts.map(o => o.trim()).filter(Boolean);
  const same = filled.some((o, i) => filled.indexOf(o) !== i);
  const why = !q.trim() ? "Write a question" : filled.length < 2 ? "Add at least two options" : same ? "Two options are the same" : "";

  const edit = (i: number, v: string) => {
    const next = opts.map((o, j) => (j === i ? v : o));
    // Keep one empty row at the end to type the next option into.
    setOpts(next.every(o => o.trim()) && next.length < MAX_OPTIONS ? [...next, ""] : next);
  };
  const drop = (i: number) => setOpts(o => (o.length > 2 ? o.filter((_, j) => j !== i) : o.map((x, j) => (j === i ? "" : x))));
  const send = async () => {
    if (why || busy) return;
    setBusy(true);
    if (await sendPoll(c, q, filled, multi)) close(); else setBusy(false);
  };

  return (
    <>
      <div className="popscrim" onClick={close} />
      <form className="pollform" aria-label="New poll" onSubmit={e => { e.preventDefault(); void send(); }}>
        <h4>New poll</h4>
        <label className="pf-l" htmlFor="poll-q">Question</label>
        <input id="poll-q" ref={first} className="pf-in" value={q} maxLength={MAX_QUESTION} onChange={e => setQ(e.target.value)} placeholder="Ask a question" dir="auto" autoComplete="off" />
        <span className="pf-l" id="poll-o">Options</span>
        <div className="pf-opts" role="group" aria-labelledby="poll-o">
          {opts.map((o, i) => (
            <div key={i} className="pf-row">
              <input className="pf-in" value={o} maxLength={MAX_OPTION} onChange={e => edit(i, e.target.value)} placeholder={`Option ${i + 1}`} aria-label={`Option ${i + 1}`} dir="auto" autoComplete="off" />
              {o ? <button type="button" className="ib" onClick={() => drop(i)} aria-label={`Remove option ${i + 1}`}><Icon n="close" c="s18" /></button> : null}
            </div>
          ))}
        </div>
        <button type="button" className="pf-multi" role="switch" aria-checked={multi} onClick={() => setMulti(m => !m)}>
          <span>Allow several answers</span><span className="am-sw" aria-hidden="true"><i /></span>
        </button>
        <div className="pf-foot">
          <span className="pf-why" role="status">{why}</span>
          <button type="button" className="mini" onClick={close}>Cancel</button>
          <button type="submit" className="pf-send" disabled={!!why || busy} aria-busy={busy}>{busy ? "Sending…" : "Send poll"}</button>
        </div>
      </form>
    </>
  );
}
