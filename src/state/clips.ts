/* TikTok and Instagram videos someone sent: the home server fetches one when the owner taps "Watch here".
   Answers are kept for the session so scrolling back does not ask again. */
import { getBackend } from "../core/backend";
import type { Clip } from "../core/types";

const seen = new Map<string, Promise<Clip>>();

export function loadClip(url: string): Promise<Clip> {
  let p = seen.get(url);
  if (!p) {
    p = getBackend().then(b => b.clip(url));
    p.catch(() => seen.delete(url)); // a failure may be retried
    seen.set(url, p);
  }
  return p;
}
