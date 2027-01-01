/* First-run setup, shown once after the app is installed: your name, your language, the daily feed time (desktop
   and Android apps), then AI and connected apps. Every step can be skipped and changed later in Settings. */
import { useState } from "react";
import { getBackend } from "../core/backend";
import { openPage, toast } from "../state/actions";
import { loadAiConfig } from "../state/aiActions";
import { FEED_CHOICES_MIN, feedSupported, lastLimitMin, setDefaultLimit } from "../state/feed";
import { langName, setLangPrefs, useLang } from "../state/lang";
import { linkedBridges } from "../state/selectors";
import { setState, useStore } from "../state/store";
import type { PageKind } from "../state/store";
import { PF } from "./Icons";
import { LangList } from "./LangPage";
import { Logo } from "./Logo";
import { Radio, SRow, Toggle } from "./SRow";
import "../styles/setup.css";

const KEY = "quipu.setupDone";
const MAX_NAME = 25;

export function setupDone(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return true; } // no storage: never nag on every start
}
export function markSetupDone(): void {
  try { localStorage.setItem(KEY, "1"); } catch { /* shown again next time */ }
}

type Step = "name" | "lang" | "feed" | "more";
const TITLE: Record<Step, string> = { name: "What should we call you?", lang: "Which language do you read?", feed: "How long on the feed each day?", more: "Two more things" };
const NOTE: Record<Step, string> = {
  name: "Your name in Quipu. People in your chats still see the name from each app.",
  lang: "To translate a message, hold it (or right-click it) and pick Translate.",
  feed: "You confirm it when you open the feed. When the time is up, the feed stays closed until tomorrow.",
  more: "Both can wait. You find them in Settings.",
};

export function Setup({ onDone }: { onDone: () => void }) {
  const s = useStore();
  const lang = useLang();
  const [steps] = useState<Step[]>(() => ["name", "lang", ...(feedSupported() ? ["feed" as const] : []), "more"]);
  const [i, setI] = useState(0);
  const [typed, setTyped] = useState<string | null>(null); // null: not touched, show the saved name
  const [mins, setMins] = useState(lastLimitMin);
  const [busy, setBusy] = useState(false);
  const step = steps[i];
  const name = typed ?? (s.me.name === "You" ? "" : s.me.name);
  const linked = linkedBridges(s);

  async function next() {
    if (step === "name" && name.trim() && name.trim() !== s.me.name) {
      setBusy(true);
      try { setState({ me: await (await getBackend()).editMe({ name: name.trim() }) }); }
      catch { toast("Couldn't save your name. You can set it in Profile"); }
      setBusy(false);
    }
    if (step === "feed") setDefaultLimit(mins);
    if (i + 1 < steps.length) {
      if (steps[i + 1] === "more") void loadAiConfig();
      setI(i + 1);
    } else onDone();
  }
  const open = (k: PageKind) => { onDone(); openPage(k); };

  return (
    <div className="setup" role="dialog" aria-modal="true" aria-labelledby="su-title">
      <div className="su-card">
        <header className="su-top">
          <Logo size={36} />
          <span className="su-step" aria-label={`Step ${i + 1} of ${steps.length}`}>{steps.map((k, n) => <i key={k} className={n <= i ? "on" : ""} />)}</span>
          <button className="su-skip" onClick={onDone}>Skip</button>
        </header>
        <h1 id="su-title">{i === 0 ? "Welcome to Quipu" : TITLE[step]}</h1>
        <p className="su-note">{i === 0 ? "All your chats in one place. A few questions and you are in." : NOTE[step]}</p>
        <div className="su-body">
          {step === "name" ? (
            <label className="lsname su-name"><span>{TITLE.name}</span>
              <input value={name} maxLength={MAX_NAME} autoFocus autoComplete="name" placeholder="Your name"
                onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void next(); }} />
              <small>{NOTE.name}</small></label>
          ) : step === "lang" ? (
            <>
              <LangList on={lang.to} onPick={code => setLangPrefs({ to: code })} />
              <div className="grp"><SRow icon="globe" t="Translate automatically" d={`Messages in other languages open in ${langName(lang.to)}`}
                onClick={() => setLangPrefs({ auto: !lang.auto })} right={<Toggle on={lang.auto} />} /></div>
            </>
          ) : step === "feed" ? (
            <div className="grp" role="radiogroup" aria-labelledby="su-title">
              {FEED_CHOICES_MIN.map(m => (
                <button key={m} role="radio" aria-checked={mins === m} className="lng-row" onClick={() => setMins(m)}>
                  <span>{m} minutes</span><Radio on={mins === m} /></button>
              ))}
            </div>
          ) : (
            <div className="grp">
              <SRow icon="ai" t="Set up AI" d={s.aiConf?.name ? `Now: ${s.aiConf.name}` : "For translation, the daily recap and Ask AI"} onClick={() => open("ai")} />
              <SRow icon="link" t="Connect your apps" d={linked.length ? `Connected: ${linked.map(b => PF[b.pf].name).join(", ")}` : "WhatsApp, Instagram, Telegram and more"} onClick={() => open("apps")} />
            </div>
          )}
        </div>
        <footer className="su-foot">
          {i > 0 ? <button className="su-back" onClick={() => setI(i - 1)}>Back</button> : <span />}
          <button className="su-next" disabled={busy} onClick={() => void next()}>{i + 1 < steps.length ? "Next" : "Finish"}</button>
        </footer>
      </div>
    </div>
  );
}
