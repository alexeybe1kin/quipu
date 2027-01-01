/* Phones: emoji, GIFs and stickers in the keyboard's place, so the message box and the chat hold still while the two
   swap. The switch between the three is on top, the categories are at the bottom under the thumb. It stays open while
   you send. Pulled up by its top row it grows until the message box is under the chat's header; the search opens it
   that far too, above the keyboard. */
import { useCallback, useRef, useState } from "react";
import type { ChatView } from "../state/store";
import { Icon } from "./Icons";
import { keyboardHeight } from "./keyboardSpace";
import { eraseBack, PickerEmoji } from "./PickerEmoji";
import { PickerGifs } from "./PickerGifs";
import { PickerSearch, PickerTabs, usePicker } from "./PickerSearch";
import { USUAL, useKeyboardSheet } from "./useKeyboardSheet";

const HEADER = 68;      // the chat's header, which stays in view
const TOO_LOW = 360;    // a pane (a phone on its side) with no room to leave free

/** The chat's header and the message box with everything on it. */
function room(pane: HTMLElement): number {
  if (pane.offsetHeight < TOO_LOW) return 0;
  const box = pane.querySelector<HTMLElement>(".cbot");
  return HEADER + (box?.offsetHeight ?? 0) - (parseFloat(pane.style.getPropertyValue("--space")) || 0);
}
const nothing = () => undefined;

export function PickerSheet({ c, close }: { c: ChatView; close: () => void }) {
  const { tab, pick, q, setQ } = usePicker();
  const [searching, setSearching] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const endSearch = useCallback(() => { setSearching(false); setQ(""); }, [setQ]);
  const motion = useKeyboardSheet({
    sheet, grows: true, room,
    rest: pane => Math.min(keyboardHeight() || USUAL, pane * 0.6),
    onStop: s => { if (s === "closed") close(); else if (s === "rest") endSearch(); },
  });
  const search = { q, setQ };
  return (
    <div className="psheet" ref={sheet} data-search={searching} role="dialog" aria-label="Emoji, GIFs and stickers">
      <div className="ps-in">
        <span className="as-grab" aria-hidden="true" />
        {searching ? <PickerSearch tab={tab} q={q} setQ={setQ} onBack={() => { endSearch(); motion.current?.go("rest"); }} /> : (
          <div className="ps-top">
            <button className="ib" onClick={() => setSearching(true)} aria-label="Search"><Icon n="search" /></button>
            <PickerTabs tab={tab} pick={pick} />
            {tab === "emoji" ? <button className="ib" onClick={eraseBack} aria-label="Delete"><Icon n="erase" /></button> : <span className="ps-gap" />}
          </div>
        )}
        {tab === "emoji" ? <PickerEmoji {...search} /> : <PickerGifs key={tab} c={c} stickers={tab === "sticker"} sent={nothing} small {...search} />}
      </div>
    </div>
  );
}
