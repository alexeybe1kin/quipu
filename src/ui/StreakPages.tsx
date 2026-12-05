/* Auto streak for TikTok: the global page (Settings > Streaks) and one chat's page. Everything saves as it changes,
   except typed messages, which save on Add / Save / Enter. The server sends the messages; this only sets the rules. */
import { useEffect, useState } from "react";
import type { KeyboardEvent } from "react";
import type { StreakChat } from "../core/types";
import { openPage } from "../state/actions";
import { chatById } from "../state/selectors";
import { chatChange, saveChatStreak, saveStreak, sentWhen, streakStatus, useStreak } from "../state/streakActions";
import { useStore } from "../state/store";
import { Avatar } from "./Avatar";
import { Icon } from "./Icons";
import { Radio, SRow, Toggle } from "./SRow";

const MAX_TEXTS = 20;
const MAX_LEN = 200;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const onEnter = (f: () => void) => (e: KeyboardEvent) => { if (e.key === "Enter") f(); };

/** A time field that saves when it loses focus (or on Enter) with a valid, changed value. */
function TimeField({ label, value, save }: { label: string; value: string; save: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const done = () => { if (HHMM.test(v) && v !== value) save(v); else setV(value); };
  return (
    <label className="lsname stk-time"><span>{label}</span>
      <input type="time" value={v} onChange={e => setV(e.target.value)} onBlur={done} onKeyDown={onEnter(done)} /></label>
  );
}

/** A TikTok chat's photo: the chat from the inbox when it is there, else the photo the streak list sent. */
function Face({ c, cls = "xs" }: { c: StreakChat; cls?: string }) {
  const chat = chatById(useStore(), c.chat);
  if (chat) return <Avatar c={chat} cls={cls} ring={false} />;
  return <span className={`av ${cls}`}>{c.photo ? <img src={c.photo} alt="" loading="lazy" /> : (c.name.trim()[0] || "?").toUpperCase()}</span>;
}

/** The owner's messages: one row each (remove, but never the last), then a field to add one. */
function MyMessages({ texts }: { texts: string[] }) {
  const [draft, setDraft] = useState("");
  const t = draft.trim();
  const full = texts.length >= MAX_TEXTS;
  const add = async () => {
    if (!t || full || t.length > MAX_LEN) return;
    if (texts.includes(t)) { setDraft(""); return; }
    if (await saveStreak({ texts: [...texts, t] })) setDraft("");
  };
  return (
    <>
      <div className="sec">My messages · {texts.length}</div>
      <div className="stk-msgs">
        {texts.map((x, i) => (
          <div key={`${i}:${x}`} className="stk-msg"><span>{x}</span>
            <button className="keye" aria-label={`Remove "${x}"`} disabled={texts.length < 2}
              onClick={() => void saveStreak({ texts: texts.filter((_, j) => j !== i) })}><Icon n="close" c="s18" /></button></div>
        ))}
      </div>
      <div className="stk-add">
        <input value={draft} maxLength={MAX_LEN} disabled={full} onChange={e => setDraft(e.target.value)} onKeyDown={onEnter(() => void add())}
          placeholder={full ? `Up to ${MAX_TEXTS} messages` : "Add a message"} aria-label="New streak message" />
        <button className="kbtn solid" onClick={() => void add()} disabled={!t || full}>Add</button>
      </div>
      <p className="sd">Quipu picks one at random each day.{texts.length < 2 ? " Keep at least one." : ""}</p>
    </>
  );
}

export function StreakPage() {
  const s = useStreak();
  if (!s) return <p className="sd">Loading…</p>;
  const { conf, chats } = s;
  const on = chats.filter(c => c.on).length;
  return (
    <>
      <p className="sd">Keeps your TikTok streaks alive: if you haven't written to someone by the time below, Quipu sends one message for you.</p>
      <div className="sec">Everyone</div>
      <SRow icon="flame" t="Auto streak on all TikTok chats" d={chats.length ? `On for ${on} of ${chats.length}` : undefined}
        onClick={() => void saveStreak({ on: !conf.on })} right={<Toggle on={conf.on} />} />
      <div className="sec">When</div>
      <TimeField label="Send at" value={conf.at} save={at => void saveStreak({ at })} />
      <p className="sd">Only if you haven't written to them that day</p>
      <SRow icon="chats" t="Only while they write too" d="Stops when they haven't written since yesterday"
        onClick={() => void saveStreak({ both: !conf.both })} right={<Toggle on={conf.both} />} />
      <div className="sec">What it sends</div>
      <SRow icon="pencil" t="One of my messages" onClick={() => void saveStreak({ what: "text" })} right={<Radio on={conf.what === "text"} />} />
      <SRow icon="wand" t="AI writes a short message" d="In the chat's language. Uses your AI from Settings > AI; chats the AI can't read get one of your messages"
        onClick={() => void saveStreak({ what: "ai" })} right={<Radio on={conf.what === "ai"} />} />
      <MyMessages texts={conf.texts} />
      <div className="sec">People{chats.length ? ` · ${chats.length}` : ""}</div>
      {chats.length ? chats.map(c => (
        <button key={c.chat} className="li" onClick={() => openPage("streakChat", c.chat, "streak")}>
          <Face c={c} /><div className="tx"><div className="a"><b>{c.name}</b></div><div className="b">{streakStatus(c)}</div></div>
          <Icon n="chev" c="s18 chev" />
        </button>
      )) : <>
        <p className="sd">No TikTok chats yet. Connect TikTok in Connected apps.</p>
        <SRow icon="link" t="Connected apps" onClick={() => openPage("apps")} />
      </>}
    </>
  );
}

/** One chat's own message: typed, then saved on Save or Enter; Clear goes back to the owner's list. */
function OwnMessage({ c }: { c: StreakChat }) {
  const [v, setV] = useState(c.text ?? "");
  useEffect(() => setV(c.text ?? ""), [c.text]);
  const t = v.trim();
  const save = () => { if (t && t !== c.text && t.length <= MAX_LEN) void saveChatStreak(c.chat, chatChange(c, { text: t })); };
  return (
    <>
      <div className="sec">Own message</div>
      <div className="stk-add">
        <input value={v} maxLength={MAX_LEN} onChange={e => setV(e.target.value)} onKeyDown={onEnter(save)} placeholder="Uses your list" aria-label="Own message" />
        <button className="kbtn solid" onClick={save} disabled={!t || t === c.text}>Save</button>
        {c.text !== null ? <button className="kbtn" onClick={() => void saveChatStreak(c.chat, chatChange(c, { text: null }))}>Clear</button> : null}
      </div>
    </>
  );
}

export function StreakChatPage({ id }: { id?: string }) {
  const s = useStreak();
  if (!s) return <p className="sd">Loading…</p>;
  const c = s.chats.find(x => x.chat === id);
  if (!c) return <p className="sd">Auto streak works in one-to-one TikTok chats only.</p>;
  const mode = (m: StreakChat["mode"]) => () => { if (c.mode !== m) void saveChatStreak(c.chat, chatChange(c, { mode: m })); };
  return (
    <>
      <div className="phead"><Face c={c} cls="lg" /><b>{c.name}</b><span>{c.on ? "Auto streak on" : "Auto streak off"}</span></div>
      <div className="sec">Auto streak</div>
      <SRow icon="flame" t={`Same as everyone (${s.conf.on ? "on" : "off"})`} onClick={mode("auto")} right={<Radio on={c.mode === "auto"} />} />
      <SRow icon="check" t="Always on" onClick={mode("on")} right={<Radio on={c.mode === "on"} />} />
      <SRow icon="ban" t="Off" onClick={mode("off")} right={<Radio on={c.mode === "off"} />} />
      <OwnMessage c={c} />
      <p className="sd">{c.text === null ? `Sends one of your ${s.conf.texts.length} messages${s.conf.what === "ai" ? " (or an AI line)" : ""}` : "Sends this every time"}</p>
      <div className="sec">Own time</div>
      <TimeField label="Send at" value={c.at ?? s.conf.at} save={at => void saveChatStreak(c.chat, chatChange(c, { at }))} />
      {c.at !== null
        ? <div className="kact stk-act"><button className="kbtn" onClick={() => void saveChatStreak(c.chat, chatChange(c, { at: null }))}>Use the global time ({s.conf.at})</button></div>
        : <p className="sd">The global time</p>}
      <p className="sd">{c.last ? `Last streak message: ${sentWhen(c.last)}` : "No streak message sent yet"}</p>
    </>
  );
}
