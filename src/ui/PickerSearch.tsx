/* What the desktop picker and the phone's panel share: the three tabs, the search field, and the tab's content. */
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import "../styles/picker.css";
import { STICKER_APPS } from "../state/gifActions";
import { cx } from "../state/selectors";
import type { ChatView } from "../state/store";
import { Icon, PF } from "./Icons";
import type { IconName } from "./Icons";

export interface SearchProps {
  q: string;
  setQ: (q: string) => void;
  /** The search field, where the picker shows it under the categories. */
  field?: ReactNode;
}

export type Tab = "emoji" | "gif" | "sticker";
const TABS: [Tab, IconName, string][] = [["emoji", "smile", "Emoji"], ["gif", "gif", "GIFs"], ["sticker", "sticker", "Stickers"]];
const HINT: Record<Tab, string> = { emoji: "Search emoji", gif: "Search GIFs via GIPHY", sticker: "Search your stickers and GIPHY" };
const MAX_QUERY = 50;
const KEY = "quipu.pickerTab";

function lastTab(): Tab {
  try { const t = localStorage.getItem(KEY); return t === "gif" || t === "sticker" ? t : "emoji"; } catch { return "emoji"; }
}

/** The open tab (the one used last at first) and what is typed in its search. */
export function usePicker() {
  const [tab, setTab] = useState<Tab>(lastTab);
  const [q, setQ] = useState("");
  const pick = (t: Tab) => { setTab(t); setQ(""); try { localStorage.setItem(KEY, t); } catch { /* private mode: not remembered */ } };
  return { tab, pick, q, setQ };
}

/** How a GIF arrives in this chat's app. */
export const gifNote = (c: ChatView): string =>
  `On ${PF[c.pf].name} a GIF goes out as a ${STICKER_APPS.includes(c.pf) ? "moving sticker" : "short looping video"}`;

export function PickerTabs({ tab, pick }: { tab: Tab; pick: (t: Tab) => void }) {
  return (
    <div className="pk-tabs" role="tablist" aria-label="Picker">
      {TABS.map(([k, icon, name]) => (
        <button key={k} role="tab" aria-selected={tab === k} aria-label={name} title={name} className={cx(tab === k && "on")} onClick={() => pick(k)}><Icon n={icon} c="s20" /></button>
      ))}
    </div>
  );
}

export function PickerSearch({ tab, q, setQ, onBack }: { tab: Tab; q: string; setQ: (q: string) => void; onBack?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const Box = onBack ? "div" : "label"; // a label would press the back button for a tap beside the text
  return (
    <Box className="pk-q">
      {onBack ? <button className="ib" onClick={onBack} aria-label="Close search"><Icon n="back" c="s20" /></button> : <Icon n="search" c="s20" />}
      <input ref={input} value={q} maxLength={MAX_QUERY} autoFocus={!!onBack} onChange={e => setQ(e.target.value)} placeholder={HINT[tab]} aria-label={HINT[tab]} />
      {q ? <button className="ib" onClick={() => { setQ(""); input.current?.focus(); }} aria-label="Clear search"><Icon n="close" c="s18" /></button> : null}
    </Box>
  );
}
