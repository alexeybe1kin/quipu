/* Which Quipu server this device talks to. The address and its key are typed once (first run, or Settings >
   Server) and kept on this device only. A build may carry its own server (VITE_QUIPU_SERVER); what is saved here
   wins over it. Nothing here is an account: the server is the owner's own machine. */

export interface Conn { url: string; token: string }
type Saved = Conn | { off: true } | { demo: true };
export type ConnState =
  | { k: "server"; conn: Conn; own: boolean } // own: typed on this device (not the one built in)
  | { k: "demo" }                             // sample data, no server
  | { k: "ask" };                             // nothing yet: show the connect screen

const KEY = "quipu.server";

function read(): Saved | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Record<string, unknown> | null;
    if (!v || typeof v !== "object") return null;
    if (typeof v.url === "string" && v.url && typeof v.token === "string") return { url: v.url, token: v.token };
    if (v.demo === true) return { demo: true };
    if (v.off === true) return { off: true };
  } catch { /* unreadable: as if nothing was saved */ }
  return null;
}
function write(v: Saved | null): void {
  try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* kept for this visit only */ }
}

export function builtIn(): Conn | null {
  const url = (import.meta.env.VITE_QUIPU_SERVER as string | undefined) ?? "";
  return url ? { url, token: (import.meta.env.VITE_QUIPU_TOKEN as string | undefined) ?? "" } : null;
}

export function connState(): ConnState {
  const saved = read(), built = builtIn();
  if (saved && "url" in saved) return { k: "server", conn: saved, own: true };
  if (saved && "demo" in saved) return { k: "demo" };
  if (saved && "off" in saved) return { k: "ask" };
  if (built) return { k: "server", conn: built, own: false };
  return import.meta.env.DEV ? { k: "demo" } : { k: "ask" }; // development without a server: sample data
}
export const currentConn = (): Conn | null => { const s = connState(); return s.k === "server" ? s.conn : null; };

export const saveConn = (c: Conn): void => write(c);
export const pickDemo = (): void => write({ demo: true });
/** Forgets the server: the connect screen shows on the next start (also over a built-in server). */
export const forgetConn = (): void => write(builtIn() ? { off: true } : null);
/** Back to the server this build came with. */
export const pickBuiltIn = (): void => write(null);

/** An address as typed -> the form the app uses: a scheme, no trailing slash or /v1. Null when it is not an address. */
export function tidyUrl(typed: string): string | null {
  const t = typed.trim();
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    if (!u.hostname || u.username || u.password) return null;
    return (u.origin + u.pathname).replace(/\/+$/, "").replace(/\/v1$/, "");
  } catch { return null; }
}

const TEST_MS = 8000;

/** Asks the server who the owner is: null when it answers with this key, otherwise what went wrong. */
export async function testConn(c: Conn): Promise<string | null> {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), TEST_MS);
  try {
    const res = await fetch(`${c.url}/v1/me`, { signal: stop.signal, headers: c.token ? { Authorization: `Bearer ${c.token}` } : {} });
    if (res.ok) return null;
    return res.status === 401 || res.status === 403 ? "That key is not right for this server" : "That address answered, but not like a Quipu server";
  } catch {
    return "Couldn't reach that address. Check it, and that this device can reach your server";
  } finally { window.clearTimeout(timer); }
}
