/* Apple (iOS) emoji everywhere, drawn from one sprite sheet (emoji-datasource-apple 16.0, iOS 18.4), so every
   device shows the same look. The artwork is Apple's: fine for this private app, not for a public release.
   The real character stays inside each picture, so selecting and copying text still copies the emoji.
   Rebuild the map and sheet with scripts/build-emoji.mjs. */
import type { CSSProperties, ReactNode } from "react";
import MAP from "./emojiMap.json";

const CELLS = MAP as Record<string, number>;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Cheap test before the grapheme walk: any pictograph, flag letter or keycap. */
const MAYBE = /[\p{Extended_Pictographic}\p{Regional_Indicator}⃣]/u;
const FE0F = 0xfe0f;

/** The sheet cell (x * 100 + y) for one grapheme, or undefined when it is not an emoji we can draw. */
export function emojiCell(g: string): number | undefined {
  if (!MAYBE.test(g)) return undefined;
  const cps = [...g].map(c => c.codePointAt(0) ?? 0);
  const cell = CELLS[cps.filter(c => c !== FE0F).map(c => c.toString(16)).join("-")];
  if (cell === undefined) return undefined;
  if (cell >= 0) return cell;
  return cps.includes(FE0F) ? -cell - 1 : undefined; // ©, ↔, ▶… stay text unless FE0F asks for the emoji
}

function Pic({ g, cell }: { g: string; cell: number }) {
  const style = { "--ex": Math.floor(cell / 100), "--ey": cell % 100 } as CSSProperties;
  return <span className="emo" role="img" aria-label={g} style={style}>{g}</span>;
}

/** Text with its emoji drawn as Apple's. */
export function Emo({ t }: { t: string }) {
  if (!t || !MAYBE.test(t)) return <>{t}</>;
  const out: ReactNode[] = [];
  let text = "";
  for (const { segment } of graphemes.segment(t)) {
    const cell = emojiCell(segment);
    if (cell === undefined) { text += segment; continue; }
    if (text) { out.push(text); text = ""; }
    out.push(<Pic key={out.length} g={segment} cell={cell} />);
  }
  if (text) out.push(text);
  return <>{out}</>;
}

/** True when the text is only one to three emoji (shown big, like iOS). */
export function onlyEmoji(t: string): boolean {
  const gs = [...graphemes.segment(t.trim())].map(s => s.segment).filter(s => s.trim());
  return gs.length > 0 && gs.length <= 3 && gs.every(g => emojiCell(g) !== undefined);
}
