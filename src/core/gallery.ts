/* The phone's own photos and videos, for the attach panel. The Android app reads them (src-tauri/src/gallery.rs and
   GalleryPlugin.kt) after the owner allows it. With sample data in a browser there are drawn ones; anywhere else there
   is no gallery and the panel only has its buttons. */
import { currentConn } from "./conn";
import { inTauri, invoke } from "./native";

/** some: Android lets Quipu see only the photos the owner chose. */
export type GalleryAccess = "all" | "some" | "no";
export interface Shot { id: string; video: boolean; name: string; mime: string; size: number; dur?: number; thumb: string }
export interface Album { id: string; name: string; count: number }

const onPhone = () => inTauri() && /Android/.test(navigator.userAgent);
const sample = () => !inTauri() && !currentConn();
export const hasGallery = (): boolean => onPhone() || sample();

export const PAGE = 24;

export async function galleryAccess(): Promise<GalleryAccess> {
  if (!onPhone()) return sample() ? "all" : "no";
  return (await invoke<{ access: GalleryAccess }>("gallery_access"))?.access ?? "no";
}

/** Shows Android's own question. */
export async function askGallery(): Promise<GalleryAccess> {
  if (!onPhone()) return galleryAccess();
  return (await invoke<{ access: GalleryAccess }>("gallery_ask"))?.access ?? "no";
}

/** One page of photos and videos, newest first; `album` null is every folder. */
export async function galleryShots(album: string | null, offset: number): Promise<{ shots: Shot[]; more: boolean }> {
  if (!onPhone()) {
    const all = SAMPLES.filter(s => !album || (album === "videos") === s.video);
    return { shots: all.slice(offset, offset + PAGE), more: offset + PAGE < all.length };
  }
  return (await invoke<{ shots: Shot[]; more: boolean }>("gallery_shots", { album, offset, limit: PAGE })) ?? { shots: [], more: false };
}

export async function galleryAlbums(): Promise<Album[]> {
  if (!onPhone()) {
    const videos = SAMPLES.filter(s => s.video).length;
    return [{ id: "camera", name: "Camera", count: SAMPLES.length - videos }, { id: "videos", name: "Videos", count: videos }];
  }
  return (await invoke<{ albums: Album[] }>("gallery_albums"))?.albums ?? [];
}

/** The file itself, ready to send. */
export async function readShot(s: Shot): Promise<File> {
  if (!onPhone()) return new File([decodeURIComponent(s.thumb.split(",")[1])], `${s.name}.svg`, { type: "image/svg+xml" });
  const bytes = await invoke<ArrayBuffer>("gallery_read", { id: s.id });
  if (!bytes) throw new Error("Couldn't read the photo");
  return new File([bytes], s.name, { type: s.mime });
}

/* Sample photos: simple drawn landscapes, so they need no network. A sample "video" is a picture with a length on it. */
const SAMPLES: Shot[] = Array.from({ length: 60 }, (_, i) => {
  const hue = (i * 47) % 360, sun = 40 + ((i * 53) % 130), hill = 120 + ((i * 29) % 50), video = i % 9 === 4;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="hsl(${hue} 38% 38%)"/>`
    + `<circle cx="${sun}" cy="${50 + (i % 4) * 14}" r="${16 + (i % 3) * 7}" fill="hsl(${(hue + 40) % 360} 75% 80%)"/>`
    + `<path d="M0 ${hill}L${60 + (i % 5) * 16} ${hill - 46}L200 ${hill + 8}V200H0z" fill="hsl(${hue} 34% 24%)"/><path d="M0 ${hill + 30}L140 ${hill - 6}L200 ${hill + 24}V200H0z" fill="hsl(${hue} 32% 16%)"/></svg>`;
  return { id: `s${i}`, video, name: `sample-${i + 1}`, mime: "image/svg+xml", size: svg.length, dur: video ? 5000 + i * 1300 : undefined, thumb: `data:image/svg+xml,${encodeURIComponent(svg)}` };
});
