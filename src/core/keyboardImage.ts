/* Images from the Android keyboard (its clipboard, stickers, GIFs). The system webview offers these to a page only in
   some versions, so the app takes them itself (KeyboardImages.kt) and hands them over as an event on the window. */

const EVENT = "quipu:keyboard-image";
interface Sent { type: string; data: string } // data: base64

/** Calls `onImage` for each image the keyboard inserts. Returns the unsubscribe function. */
export function onKeyboardImage(onImage: (f: File) => void): () => void {
  const got = (e: Event) => {
    const { type, data } = (e as CustomEvent<Sent>).detail;
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const now = Date.now();
    onImage(new File([bytes], `image-${now}.${type.split("/")[1] ?? "png"}`, { type, lastModified: now }));
  };
  window.addEventListener(EVENT, got);
  return () => window.removeEventListener(EVENT, got);
}
