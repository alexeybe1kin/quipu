/* The owner's photo: picked on the device, cut to a centred square and made small here, then sent to
   social-core, which keeps it in the Matrix profile (so every Quipu device shows the same photo). */
import { getBackend } from "../core/backend";
import { closeSheet, toast } from "./actions";
import { getState, setState } from "./store";
import type { Platform } from "../core/types";

const SIDE = 512;     // pixels; the apps show it at 256 at most
const QUALITY = 0.86;

/** A centred square JPEG of the picked image. */
export async function squareJpeg(file: File, most = SIDE): Promise<Blob> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(most, side);
  const g = canvas.getContext("2d");
  if (!g) throw new Error("no canvas");
  g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  img.close();
  return new Promise((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(new Error("no image"))), "image/jpeg", QUALITY));
}

export async function setPhotoFrom(file: File | undefined): Promise<void> {
  if (!file) return;
  if (!file.type.startsWith("image/")) { toast("Pick a photo"); return; }
  toast("Updating your photo…");
  try {
    const photo = await squareJpeg(file);
    const me = await (await getBackend()).setMyPhoto(photo);
    setState({ me });
    toast("Photo updated");
  } catch {
    toast("Couldn't update your photo. Try again");
  }
}

export async function removePhoto(): Promise<void> {
  closeSheet();
  try {
    const me = await (await getBackend()).removeMyPhoto();
    setState({ me });
    toast("Photo removed");
  } catch {
    toast("Couldn't remove your photo. Try again");
  }
}

/** Saves your name and About line (only what changed). */
export async function saveMe(name: string, about: string): Promise<void> {
  const me = getState().me;
  const patch: { name?: string; about?: string } = {};
  if (name.trim() !== me.name) patch.name = name.trim();
  if (about.trim() !== (me.about ?? "")) patch.about = about.trim();
  try {
    setState({ me: await (await getBackend()).editMe(patch) });
    closeSheet();
    toast("Profile saved");
  } catch (e) {
    toast(e instanceof Error && e.message ? e.message : "Couldn't save your profile. Try again");
  }
}

/** Takes your name and photo from one linked app. */
export async function copyMeFrom(pf: Platform, appName: string): Promise<void> {
  toast(`Copying from ${appName}…`);
  try {
    setState({ me: await (await getBackend()).copyMe(pf) });
    toast(`Name and photo copied from ${appName}`);
  } catch {
    toast(`Couldn't copy from ${appName}. Try again`);
  }
}
