/**
 * Cookie-authenticated JSON endpoints must only accept requests from our own
 * pages. Browsers always send Origin on cross-site POSTs, so a mismatch (or a
 * missing Origin together with a cross-site Sec-Fetch-Site) is refused.
 */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (origin) {
    try { return new URL(origin).host === host; } catch { return false; }
  }
  const site = req.headers.get("sec-fetch-site");
  return site === null || site === "same-origin" || site === "none";
}
