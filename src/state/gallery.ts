/* What the attach panel shows of the phone's gallery: access, the photos loaded so far, and the chosen album. */
import { useSyncExternalStore } from "react";
import { askGallery, galleryAccess, galleryAlbums, galleryShots, hasGallery } from "../core/gallery";
import type { Album, GalleryAccess, Shot } from "../core/gallery";

export interface GalleryView {
  /** none: no gallery here (a browser, a computer); wait: not known yet. */
  access: GalleryAccess | "none" | "wait";
  shots: Shot[];
  more: boolean;
  album: Album | null; // null: every folder, "Recents"
  albums: Album[];
  refused: boolean;    // the owner was asked and access is still off
  failed: boolean;
}

let view: GalleryView = { access: hasGallery() ? "wait" : "none", shots: [], more: false, album: null, albums: [], refused: false, failed: false };
let run = 0; // answers of an older request are dropped
let busy = false;
const subs = new Set<() => void>();
const set = (p: Partial<GalleryView>) => { view = { ...view, ...p }; subs.forEach(f => f()); };

export const useGallery = (): GalleryView => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => view);

/** Loads the first page again; what was there stays on screen until the new one is in. */
async function reload(): Promise<void> {
  const mine = ++run;
  busy = true;
  try {
    const page = await galleryShots(view.album?.id ?? null, 0);
    if (mine === run) set({ shots: page.shots, more: page.more, failed: false });
  } catch { if (mine === run) set({ failed: true }); }
  if (mine === run) busy = false;
}

/** The panel opens: starts at Recents with whatever was added since. */
export async function openGallery(): Promise<void> {
  if (view.access === "none") return;
  if (view.album) set({ album: null, shots: [] });
  try {
    const access = await galleryAccess();
    set({ access });
    if (access !== "no") await reload();
  } catch { set({ failed: true }); }
}

export async function moreShots(): Promise<void> {
  if (busy || !view.more) return;
  const mine = run;
  busy = true;
  try {
    const page = await galleryShots(view.album?.id ?? null, view.shots.length);
    const known = new Set(view.shots.map(s => s.id)); // a photo taken meanwhile moves the pages by one
    if (mine === run) set({ shots: [...view.shots, ...page.shots.filter(s => !known.has(s.id))], more: page.more });
  } catch { if (mine === run) set({ more: false, failed: true }); }
  if (mine === run) busy = false;
}

export async function allowGallery(): Promise<void> {
  try {
    const access = await askGallery();
    set({ access, refused: access === "no" });
    if (access !== "no") await reload();
  } catch { set({ failed: true }); }
}

export async function loadAlbums(): Promise<void> {
  try { set({ albums: await galleryAlbums() }); } catch { set({ failed: true }); }
}

export function pickAlbum(album: Album | null): void {
  set({ album, shots: [], more: false });
  void reload();
}
