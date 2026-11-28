/* Reads cookies the owner pasted for a login: a JSON object ({"sessionid": "..."}), a browser's
   "Copy as cURL" command, a "cookie:" header line, or plain "name=value; name=value". Values stay
   exactly as the browser sends them. Only the names the bridge asked for are kept. */

export function parseCookies(text: string, wanted: string[]): Record<string, string> {
  const want = new Set(wanted);
  const out: Record<string, string> = {};
  const keep = (k: string, v: string) => { const key = k.trim(); if (want.has(key) && v.trim()) out[key] = v.trim(); };
  const t = text.trim();
  if (t.startsWith("{")) {
    try {
      for (const [k, v] of Object.entries(JSON.parse(t) as Record<string, unknown>)) if (typeof v === "string") keep(k, v);
      return out;
    } catch { /* not JSON after all: read it as a cookie line */ }
  }
  // cURL: -b '...' / --cookie '...' / -H 'cookie: ...'; a raw header line: cookie: ...
  const line = /(?:-b|--cookie)\s+(['"])(.*?)\1/is.exec(t)?.[2]
    ?? /cookie:\s*([^'"\n]+)/i.exec(t)?.[1]
    ?? t;
  for (const part of line.split(/;|\n/)) {
    const i = part.indexOf("=");
    if (i > 0) keep(part.slice(0, i), part.slice(i + 1));
  }
  return out;
}
