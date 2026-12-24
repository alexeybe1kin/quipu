/* Ask AI: a chat with the AI about your own messages, answered by the model chosen in Settings > AI. */
import { useEffect, useRef, useState } from "react";
import { askAi, clearAi, loadAiConfig, onAiPrefill, takeAiPrefill } from "../state/aiActions";
import { useStore } from "../state/store";
import { Icon } from "./Icons";
import { Logo } from "./Logo";
import { Emo } from "./Emoji";

const IDEAS = ["Catch me up on today", "Who is waiting for my answer?", "What did people ask me to do?", "Any plans for this week?"];
const MAX_QUESTION = 500;
const MAX_FIELD_PX = 168; // about 7 lines, then the field scrolls

/** Enter sends on a keyboard; on a touch screen Enter makes a new line and the button sends. */
const enterSends = (): boolean => !window.matchMedia("(pointer: coarse)").matches;

export function AskAI() {
  const { ai, aiConf } = useStore();
  const local = aiConf?.local ?? true;
  useEffect(() => { void loadAiConfig(); }, []);
  const [q, setQ] = useState("");
  /* A question handed over from a chat ("Talk it over"): shown in the field, sent only when the owner sends it. */
  useEffect(() => {
    const waiting = takeAiPrefill();
    if (waiting) setQ(waiting);
    return onAiPrefill(t => { takeAiPrefill(); setQ(t); field.current?.focus(); });
  }, []);
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  /* The field grows with what you type, up to MAX_FIELD_PX. */
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_FIELD_PX)}px`;
  }, [q]);
  const busy = ai.some(t => t.busy);
  const last = ai[ai.length - 1];
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [ai.length, last?.content]);

  const send = (text = q) => { if (!text.trim() || busy) return; void askAi(text); setQ(""); };

  return (
    <section className="ask" aria-label="Ask AI about your chats">
      {ai.length ? (
        <div className="ask-log" aria-live="polite">
          <div className="ask-bar"><span><Icon n="ai" c="s16" />Ask AI</span>
            <button className="ask-new" onClick={clearAi} disabled={busy}><Icon n="plus" c="s16" />New chat</button></div>
          {ai.map((t, i) => (
            <div key={i} className={t.role === "user" ? "ask-q" : "ask-a"} dir="auto">
              {t.content ? <Emo t={t.content} /> : t.busy ? <span className="ask-wait"><span className="ask-dots" aria-hidden="true"><i /><i /><i /></span>
                {local ? "Reading your messages. On this computer that takes about a minute" : `Reading your messages with ${aiConf?.name}`}</span> : null}
              {t.read ? <span className="ask-read" dir="auto">{t.read}</span> : null}
              {t.error ? <span className="ask-err">{t.error}</span> : null}
            </div>
          ))}
          <div ref={end} />
        </div>
      ) : (
        <div className="ask-empty">
          <Logo size={48} />
          <h2>Ask about your chats</h2>
          <p>{local ? "Runs on this computer. Your messages stay here." : `Answers come from ${aiConf?.name}. Only the messages that fit your question are sent.`}</p>
          <div className="ask-ideas">{IDEAS.map(i => <button key={i} className="glass press" onClick={() => send(i)}>{i}</button>)}</div>
        </div>
      )}
      <form className="ask-in glass" onSubmit={e => { e.preventDefault(); send(); }}>
        <Icon n="ai" c="s20" />
        <textarea ref={field} rows={1} value={q} onChange={e => setQ(e.target.value)} maxLength={MAX_QUESTION} placeholder="Ask about your messages…" aria-label="Ask about your messages"
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends()) { e.preventDefault(); send(); } }} />
        <button type="submit" className="ask-go" disabled={busy || !q.trim()} aria-label="Ask"><Icon n="send" c="s20" /></button>
      </form>
    </section>
  );
}
