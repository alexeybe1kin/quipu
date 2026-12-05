/* Trust for one person as a small segmented control (Not set / Trust / Be careful) with one line on what it does. */
import type { Trust } from "../core/types";
import { cx } from "../state/selectors";
import type { ChatView } from "../state/store";
import { TRUST_NAME, TRUST_NOTE, setTrust, trustOf } from "../state/trustActions";

const LEVELS: Trust[] = ["none", "trusted", "careful"];

export function TrustPicker({ c, note = true }: { c: ChatView; note?: boolean }) {
  const cur = trustOf(c);
  return (
    <>
      <div className="chips" role="radiogroup" aria-label={`How much you trust ${c.name}`}>
        {LEVELS.map(t => (
          <button key={t} role="radio" aria-checked={cur === t} className={cx(cur === t && "on")} onClick={() => setTrust(c.id, t)}>
            {TRUST_NAME[t]}</button>
        ))}
      </div>
      {note ? <p className="sd trust-note">{TRUST_NOTE[cur]}</p> : null}
    </>
  );
}
