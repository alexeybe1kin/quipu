/* The message field: grows with the text up to a few lines, then scrolls. While it is empty it says where the message
   goes: "DM" or "GM", the app's logo drawn as part of the text, and the app's name when there is room for it. */
import { useLayoutEffect, useRef } from "react";
import type { ClipboardEvent, KeyboardEvent } from "react";
import type { Platform } from "../core/types";
import { LineLogo, PF } from "./Icons";

const MAX_LINES = 6;

/** Phones and tablets: Enter on the on-screen keyboard starts a new line, and the button sends. */
const touch = () => window.matchMedia("(pointer:coarse)").matches;

interface Props {
  value: string;
  label: string;
  /** Shown while empty in place of the DM / GM hint (a suggested reply, dictation). */
  note?: string;
  group: boolean;
  pf: Platform;
  onText: (t: string) => void;
  onSend: () => void;
  /** Tab; true when it was used. */
  onTab: () => boolean;
  onImages: (files: File[]) => void;
  onBlur: () => void;
}

export function MsgField({ value, label, note, group, pf, onText, onSend, onTab, onImages, onBlur }: Props) {
  const el = useRef<HTMLTextAreaElement>(null);

  /* As tall as the text. Measured again when the width changes (a turned phone, a button beside the field). */
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    const fit = () => {
      const css = getComputedStyle(t);
      const max = parseFloat(css.lineHeight) * MAX_LINES + parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
      t.style.height = "0";
      const full = t.scrollHeight;
      t.style.height = `${Math.min(full, max)}px`;
      t.style.overflowY = full > max ? "auto" : "hidden";
    };
    fit();
    let width = t.offsetWidth;
    const ro = new ResizeObserver(() => { if (t.offsetWidth !== width) { width = t.offsetWidth; fit(); } });
    ro.observe(t);
    return () => ro.disconnect();
  }, [value]);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return; // Enter picks a word in the input method
    if (e.key === "Enter" && !e.shiftKey && !touch()) { e.preventDefault(); onSend(); return; }
    if (e.key === "Tab" && !e.shiftKey && onTab()) {
      e.preventDefault();
      const t = e.currentTarget;
      window.setTimeout(() => t.setSelectionRange(t.value.length, t.value.length), 0);
    }
  }
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...e.clipboardData.files].filter(f => f.type.startsWith("image/"));
    if (!files.length || e.clipboardData.getData("text/plain")) return; // copied from a document: paste its text
    e.preventDefault();
    onImages(files);
  }

  return (
    <div className="msgf">
      <textarea id="msg" ref={el} rows={1} dir="auto" value={value} placeholder={note} autoComplete="off" aria-label={label}
        onChange={e => onText(e.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} onBlur={onBlur} />
      {!value && !note ? (
        <div className="msgf-hint" aria-hidden="true"><span>{group ? "GM" : "DM"}<LineLogo pf={pf} /></span><span>{PF[pf].name}</span></div>
      ) : null}
    </div>
  );
}
