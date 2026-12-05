/* Contact card: one person with all their linked accounts. Mute is set for the person (the default) and,
   where you want something different, per app: "Same as all", "Muted" or "On". */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { Backend } from "../core/backend";
import type { Contact, ContactAccount, ContactCandidate } from "../core/types";
import { openChat, toast } from "../state/actions";
import { openPhoto } from "../state/contactActions";
import { cx } from "../state/selectors";
import { Icon, PF, Pfb } from "./Icons";
import { SRow } from "./SRow";
import { Emo } from "./Emoji";

type Change = (fn: (b: Backend) => Promise<Contact>, done?: string) => Promise<void>;

function Face({ photo, name, cls }: { photo?: string; name: string; cls: string }) {
  const [broken, setBroken] = useState(false);
  return <span className={cx("av", cls)}>{photo && !broken ? <img src={photo} alt="" onError={() => setBroken(true)} /> : name[0]}</span>;
}

export function ContactSheet({ user }: { user: string }) {
  const [c, setC] = useState<Contact | null>(null);
  const [pick, setPick] = useState<ContactCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getBackend().then(b => b.contact(user)).then(x => { if (live) setC(x); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [user]);

  /** Runs a change and shows the person as the server now has it. */
  const change: Change = async (fn, done) => {
    try { setC(await fn(await getBackend())); if (done) toast(done); }
    catch { toast("Couldn't save that. Try again"); }
  };
  async function showCandidates() {
    try { setPick(await (await getBackend()).linkCandidates(user)); } catch { toast("Couldn't load your chats"); }
  }
  const reload = () => { getBackend().then(b => b.contact(user)).then(setC, () => setFailed(true)); };

  if (failed) return <div className="cempty">Couldn't load this person</div>;
  if (!c) return <div className="cempty" aria-busy="true">Loading…</div>;
  const dm = c.accounts.find(a => a.chat)?.chat;

  return (
    <>
      <div className="phead">{c.photo
        ? <button className="ph-photo" onClick={() => openPhoto(c.photoFull, c.photo)} aria-label={`See ${c.name}'s photo`}><Face photo={c.photo} name={c.name} cls="lg" /></button>
        : <Face photo={c.photo} name={c.name} cls="lg" />}<b dir="auto"><Emo t={c.name} /></b>
        <span>{c.accounts.length === 1 ? "1 account" : `${c.accounts.length} linked accounts`}</span></div>
      <div className="ptiles">
        <button disabled={!dm} onClick={() => dm && openChat(dm)}><Icon n="chats" c="s20" />Message</button>
        <button onClick={() => change(b => b.setContact(user, { muted: !c.muted }), c.muted ? "Unmuted everywhere" : "Muted everywhere")}>
          <Icon n="mute" c="s20" />{c.muted ? "Unmute all" : "Mute all"}</button>
      </div>
      <div className="sec">Mute, per app</div>
      {c.accounts.map(a => <AccountRow key={a.user} user={user} a={a} who={c.name} many={c.accounts.length > 1} change={change} unlinked={reload} />)}
      <div className="sec">Same person on another app</div>
      {pick === null
        ? <SRow icon="plus" t="Link an account" d={`Add ${c.name}'s Instagram, TikTok or another number`} onClick={showCandidates} />
        : pick.length === 0
          ? <div className="cempty">No other chats to link</div>
          : pick.slice(0, 30).map(x => (
            <button key={x.user} className="srow" onClick={() => { setPick(null); change(b => b.link(user, x.user), `Linked ${x.name}`); }}>
              <Face photo={x.photo} name={x.name} cls="xs" />
              <span><div className="t" dir="auto">{x.name}</div><div className="d">{PF[x.pf]?.name ?? "Chat"}</div></span>
              <Pfb pf={x.pf} size={22} />
            </button>
          ))}
    </>
  );
}

interface RowProps { user: string; a: ContactAccount; who: string; many: boolean; change: Change; unlinked: () => void }

const MUTE_CHOICES = [[null, "Same as all"], [true, "Muted"], [false, "On"]] as const;

function AccountRow({ user, a, who, many, change, unlinked }: RowProps) {
  const app = PF[a.pf]?.name ?? "Chat";
  async function unlink() {
    try { await (await getBackend()).unlink(a.user); toast(`${app} account is no longer part of ${who}`); unlinked(); }
    catch { toast("Couldn't unlink. Try again"); }
  }
  return (
    <div className="acct">
      <div className="acct-h">
        <Pfb pf={a.pf} size={24} />
        <span className="acct-t"><div className="t" dir="auto">{a.name}</div><div className="d">{app} · {a.on ? "muted" : "notifies you"}</div></span>
        {a.chat ? <button className="acct-go" onClick={() => openChat(a.chat!)} aria-label={`Open ${app} chat`}><Icon n="chats" c="s18" /></button> : null}
      </div>
      <div className="chips" role="radiogroup" aria-label={`Mute on ${app}`}>
        {MUTE_CHOICES.map(([v, label]) => (
          <button key={label} role="radio" aria-checked={a.muted === v} className={cx(a.muted === v && "on")}
            onClick={() => change(b => b.setAccountMute(user, a.user, v))}>{label}</button>
        ))}
        {many ? <button onClick={unlink}>Unlink</button> : null}
      </div>
    </div>
  );
}
