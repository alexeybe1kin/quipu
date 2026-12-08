/* Above "From your chats" in the sticker picker: lets the AI tag your stickers so typing a word finds them,
   and shows how far it got. The AI looks at each sticker once; new stickers are tagged as they arrive. */
import { useEffect, useState } from "react";
import { getBackend } from "../core/backend";
import type { StickerTagStatus } from "../core/types";
import { openPage, toast } from "../state/actions";

const POLL_MS = 3000;

export function StickerTagBar() {
  const [st, setSt] = useState<StickerTagStatus | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => getBackend().then(b => b.stickerTags()).then(s => { if (live) setSt(s); }, () => undefined);
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
    return () => { live = false; window.clearInterval(t); };
  }, []);
  if (!st || !st.total) return null;

  const left = st.total - st.tagged - st.failed;
  const act = (start: boolean) => getBackend().then(b => (start ? b.startStickerTags() : b.stopStickerTags())).then(setSt, () => toast("Couldn't reach your server"));
  let text: string, button: { label: string; go: () => void } | null = null;
  if (!st.ready) { text = "Set up AI to find your stickers by a word"; button = { label: "Set up AI", go: () => openPage("ai") }; }
  else if (st.working) { text = `Tagging your stickers: ${st.tagged} of ${st.total}`; button = { label: "Stop", go: () => void act(false) }; }
  else if (st.error && st.error !== "noai" && left > 0) { text = `Tagging stopped: ${st.error}`; button = { label: "Try again", go: () => void act(true) }; }
  else if (left > 0) { text = st.tagged ? `${st.tagged} of ${st.total} can be found by a word` : "Type a word, get your own stickers. The AI looks at each one once"; button = { label: st.tagged ? "Tag the rest" : "Make searchable", go: () => void act(true) }; }
  else text = `Type a word to find any of your ${st.tagged} stickers${st.failed ? ` (${st.failed} could not be read)` : ""}`;
  return (
    <div className="stk-tags" role="status">
      <span>{text}</span>
      {button ? <button className="mini" onClick={button.go}>{button.label}</button> : null}
    </div>
  );
}
