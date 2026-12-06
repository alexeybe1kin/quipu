/* The picker above the message field (the smiley button): Emoji, GIFs and Stickers on three tabs at the bottom, each
   with its own category bar and search at the top. It remembers the tab you used last. */
import { useEffect, useState } from "react";
import "../styles/picker.css";
import { cx } from "../state/selectors";
import type { ChatView } from "../state/store";
import { STICKER_APPS } from "../state/gifActions";
import { Icon, PF } from "./Icons";
import type { IconName } from "./Icons";
import { PickerEmoji } from "./PickerEmoji";
import { PickerGifs } from "./PickerGifs";

type Tab = "emoji" | "gif" | "sticker";
const TABS: [Tab, IconName, string][] = [["emoji", "smile", "Emoji"], ["gif", "gif", "GIFs"], ["sticker", "sticker", "Stickers"]];
const KEY = "quipu.pickerTab";

function lastTab(): Tab {
  try { const t = localStorage.getItem(KEY); return t === "gif" || t === "sticker" ? t : "emoji"; } catch { return "emoji"; }
}

export function Picker({ c, close }: { c: ChatView; close: () => void }) {
  const [tab, setTab] = useState<Tab>(lastTab);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [close]);
  const pick = (t: Tab) => { setTab(t); try { localStorage.setItem(KEY, t); } catch { /* private mode: not remembered */ } };
  const note = tab === "emoji" ? null : tab === "gif" && STICKER_APPS.includes(c.pf) ? `On ${PF[c.pf].name} a GIF goes out as a moving sticker`
    : tab === "gif" ? `On ${PF[c.pf].name} a GIF goes out as a short looping video` : null;
  return (
    <>
      <div className="popscrim" onClick={close} />
      <div className="picker" role="dialog" aria-label="Emoji, GIFs and stickers">
        {tab === "emoji" ? <PickerEmoji /> : <PickerGifs key={tab} c={c} stickers={tab === "sticker"} close={close} />}
        <div className="pk-foot">
          {note ? <span className="pk-note">{note}</span> : tab !== "emoji" ? <span className="pk-note">Powered by GIPHY</span> : null}
          <div className="pk-tabs" role="tablist" aria-label="Picker">
            {TABS.map(([k, icon, name]) => (
              <button key={k} role="tab" aria-selected={tab === k} aria-label={name} title={name} className={cx(tab === k && "on")} onClick={() => pick(k)}><Icon n={icon} c="s20" /></button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
