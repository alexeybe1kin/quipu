/* A person's photos: the one from their app, then the ones you added. Tap one to make it their main picture. */
import { useState } from "react";
import type { Contact } from "../core/types";
import { MAX_PERSON_PHOTOS, addPersonPhotos, removePersonPhoto, setMainPhoto } from "../state/personPhotos";
import { cx } from "../state/selectors";
import { Icon, PF } from "./Icons";
import "../styles/photos.css";

export function PersonPhotos({ user, k, onChange }: { user: string; k: Contact; onChange: (k: Contact) => void }) {
  const [busy, setBusy] = useState(false);
  const mine = k.photos;
  if (!mine) return null; // a server from before this feature
  const from = k.accounts.find(a => a.photo) ?? k.accounts[0];
  const app = from ? PF[from.pf].name : "their app";
  const own = !mine.some(p => p.main);

  async function run(work: Promise<void>) { setBusy(true); await work; setBusy(false); }

  return (
    <>
      <div className="sec">Photos</div>
      <div className="pphotos" role="group" aria-label={`${k.name}'s photos`} aria-busy={busy}>
        <button className={cx("pp", own && "on")} aria-pressed={own} disabled={busy} aria-label={`Photo from ${app}`}
          onClick={() => { if (!own) void run(setMainPhoto(user, null, onChange)); }}>
          <span className="pp-i">{from?.photo ? <img src={from.photo} alt="" /> : [...k.name][0]}</span><small>{app}</small></button>
        {mine.map((p, i) => (
          <div key={p.id} className="pp-w">
            <button className={cx("pp", p.main && "on")} aria-pressed={p.main} disabled={busy} aria-label={`Your photo ${i + 1}`}
              onClick={() => { if (!p.main) void run(setMainPhoto(user, p.id, onChange)); }}>
              <span className="pp-i"><img src={p.photo} alt="" loading="lazy" /></span>{p.main ? <small>Main</small> : null}</button>
            <button className="pp-x" disabled={busy} aria-label={`Remove your photo ${i + 1}`}
              onClick={() => void run(removePersonPhoto(user, p.id, onChange))}><Icon n="close" c="s14" /></button>
          </div>
        ))}
        {mine.length < MAX_PERSON_PHOTOS ? (
          <label className={cx("pp pp-add", busy && "busy")}>
            <span className="pp-i"><Icon n="plus" /></span><small>{busy ? "Saving…" : "Add"}</small>
            <input type="file" accept="image/*" multiple className="pp-file" disabled={busy} aria-label={`Add photos of ${k.name}`}
              onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) void run(addPersonPhotos(user, mine.length, files, onChange)); }} />
          </label>
        ) : null}
      </div>
      <p className="pp-note">Tap a photo to make it their main picture. Only you see the ones you add.</p>
    </>
  );
}
