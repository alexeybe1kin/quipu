/* The picker above the message field on a computer (the smiley button): Emoji, GIFs and Stickers on three tabs at the
   bottom, each with its own category bar and search at the top. Phones have PickerSheet. */
import { useEffect } from "react";
import type { ChatView } from "../state/store";
import { PickerEmoji } from "./PickerEmoji";
import { PickerGifs } from "./PickerGifs";
import { gifNote, PickerSearch, PickerTabs, usePicker } from "./PickerSearch";

export function Picker({ c, close }: { c: ChatView; close: () => void }) {
  const { tab, pick, q, setQ } = usePicker();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [close]);
  const search = { q, setQ, field: <PickerSearch tab={tab} q={q} setQ={setQ} /> };
  return (
    <>
      <div className="popscrim" onClick={close} />
      <div className="picker" role="dialog" aria-label="Emoji, GIFs and stickers">
        {tab === "emoji" ? <PickerEmoji {...search} /> : <PickerGifs key={tab} c={c} stickers={tab === "sticker"} sent={close} {...search} />}
        <div className="pk-foot">
          {tab === "emoji" ? null : <span className="pk-note">{tab === "gif" ? gifNote(c) : "Powered by GIPHY"}</span>}
          <PickerTabs tab={tab} pick={pick} />
        </div>
      </div>
    </>
  );
}
