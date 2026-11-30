/* Your profile in one place: name, About and photo (kept in Quipu), copied from a linked app, and where to
   change it on each app (the bridges can read your profile there but cannot change it). Plus the ⋮ menu. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { AppMe, Platform } from "../core/types";
import { openSheet, toast } from "../state/actions";
import { copyMeFrom, removePhoto, saveMe, setPhotoFrom } from "../state/profileActions";
import { useStore } from "../state/store";
import { MyPhoto } from "./Avatar";
import { Icon, PF, Pfb } from "./Icons";
import { SRow } from "./SRow";

const MAX_NAME = 25;     // WhatsApp's limit, so a name fits every app
const MAX_ABOUT = 139;   // WhatsApp's About limit

/** Where each app keeps your profile, for the "Change it there" rows. */
const WHERE: Partial<Record<Platform, string>> = {
  wa: "On your phone: WhatsApp, Settings, tap your name",
  ig: "In Instagram: Profile, Edit profile (Bio is the About)",
  tg: "In Telegram: Settings, Edit profile (Bio)",
  dc: "In Discord: You, Edit profile (About me)",
};

export function EditMeSheet() {
  const { me } = useStore();
  const [name, setName] = useState(me.name);
  const [about, setAbout] = useState(me.about ?? "");
  const [busy, setBusy] = useState(false);
  const [apps, setApps] = useState<AppMe[] | null>(null);
  useEffect(() => {
    let live = true;
    void getBackend().then(b => b.myApps()).then(a => { if (live) setApps(a); }).catch(() => { if (live) setApps([]); });
    return () => { live = false; };
  }, []);
  useEffect(() => { setName(me.name); }, [me.name]);

  const changed = name.trim() !== me.name || about.trim() !== (me.about ?? "");
  const save = async () => { setBusy(true); await saveMe(name, about); setBusy(false); };
  const copyText = (t: string, what: string) =>
    void navigator.clipboard?.writeText(t).then(() => toast(`${what} copied. Paste it in the app`), () => toast("Couldn't copy"));

  return (
    <>
      <h3>Edit profile</h3>
      <div className="emtop">
        <label className="myph-pick press" aria-label="Change your photo">
          <MyPhoto cls="big" /><span className="myph-cam"><Icon n="camera" c="s18" /></span>
          <input type="file" accept="image/*" hidden onChange={e => { void setPhotoFrom(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {me.photo ? <button className="myph-rm" onClick={() => void removePhoto()}>Remove photo</button> : null}
      </div>
      <label className="lsname"><span>Name</span>
        <input value={name} maxLength={MAX_NAME} onChange={e => setName(e.target.value)} aria-label="Your name" /></label>
      <label className="lsname"><span>About</span>
        <input value={about} maxLength={MAX_ABOUT} onChange={e => setAbout(e.target.value)} placeholder="Available, At the gym…" aria-label="About" />
        <small className="emcount" aria-hidden="true">{about.length}/{MAX_ABOUT}</small></label>
      <button className="done lssave" onClick={save} disabled={busy || !changed || !name.trim()}>Save</button>
      <p className="emnote">This is your profile in Quipu, on every device. WhatsApp and Instagram don't let Quipu change your
        profile there, so copy it across below.</p>

      {apps?.length ? <>
        <div className="sec">Copy from an app</div>
        {apps.map(a => (
          <button key={a.pf} className="li emapp" onClick={() => void copyMeFrom(a.pf, PF[a.pf].name)}>
            <span className="emav">{a.photo ? <img src={a.photo} alt="" /> : <Icon n="user" c="s20" />}<Pfb pf={a.pf} size={18} /></span>
            <div className="tx"><div className="a"><b>{a.name || "No name"}</b></div>
              <div className="b">{PF[a.pf].name}{a.handle ? ` · ${a.handle}` : ""}</div></div>
            <span className="emgo">Use this</span>
          </button>
        ))}
        <div className="sec">Change it there</div>
        {apps.map(a => (
          <SRow key={a.pf} icon="pencil" t={`On ${PF[a.pf].name}`} d={WHERE[a.pf] ?? "In the app's own profile settings"}
            onClick={() => copyText([me.name, me.about].filter(Boolean).join("\n"), me.about ? "Name and About" : "Name")}
            right={<span className="emgo">Copy</span>} />
        ))}
      </> : apps ? null : <p className="hint">Looking at your apps…</p>}
    </>
  );
}

export function MeMenuSheet() {
  const { me } = useStore();
  return (
    <>
      <h3>{me.name}</h3>
      <SRow icon="pencil" t="Edit profile" d="Name, About and photo" onClick={() => openSheet("editme")} />
      <SRow icon="chats" t="New group" d="On WhatsApp or Instagram" onClick={() => openSheet("group")} />
      <SRow icon="link" t="Connected apps" d="Link or check WhatsApp, Instagram and more" onClick={() => openSheet("apps")} />
    </>
  );
}
