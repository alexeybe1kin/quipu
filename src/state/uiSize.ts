/* Interface size: scales the whole app, like a browser's zoom. Kept on this device only. CSS `zoom` on <html> does
   the scaling; --ui carries the factor to the styles that must not scale (safe areas, viewport units, touch areas). */
import { useSyncExternalStore } from "react";

export const UI_MIN = 80;
export const UI_MAX = 120;
export const UI_STEP = 5;
const UI_DEFAULT = 100;
const KEY = "quipu.uiSize";

/** The nearest size on offer; the default for anything that is not a number. */
const tidy = (n: number): number =>
  Number.isFinite(n) ? Math.min(UI_MAX, Math.max(UI_MIN, Math.round(n / UI_STEP) * UI_STEP)) : UI_DEFAULT;

function initial(): number {
  try { return tidy(parseInt(localStorage.getItem(KEY) ?? "", 10)); } catch { return UI_DEFAULT; }
}

let size = initial();
const subs = new Set<() => void>();

/** Puts the size on the page. main.tsx calls it before the first paint, so the app never jumps on opening. */
export function applyUiSize(): void {
  const root = document.documentElement;
  root.style.setProperty("zoom", String(size / 100));
  root.style.setProperty("--ui", String(size / 100));
}

export function setUiSize(n: number): void {
  size = tidy(n);
  try { localStorage.setItem(KEY, String(size)); } catch { /* private window: kept for this visit */ }
  applyUiSize();
  subs.forEach(f => f());
  window.dispatchEvent(new Event("resize")); // whatever measured the page measures it again (the tab bar's pill)
}

export const useUiSize = (): number =>
  useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => size);

/** Screen pixels (a pointer's position, the window's size) as the pixels that styles use inside the scaled page. */
export const toCss = (px: number): number => px / (size / 100);
