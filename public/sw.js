/* Rota operator service worker. Scope: /operator.
 * - Pages under /operator: network first, falling back to the last cached copy,
 *   so a route that was open before signal dropped still works.
 * - Built assets (/_next/static, fonts, icons): cache first (they are content-hashed).
 * - API calls are never cached; the page's IndexedDB queue handles offline writes.
 */
const VERSION = "rota-op-v2";
const PAGES = `${VERSION}-pages`;
const ASSETS = `${VERSION}-assets`;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(ASSETS).then((c) => c.addAll(["/operator.webmanifest", "/icons/icon-192.png", "/icons/icon.svg"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (!key.startsWith(VERSION)) await caches.delete(key);
    await self.clients.claim();
  })());
});

const isAsset = (url) => url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || /\.(woff2?|png|svg)$/.test(url.pathname);

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (isAsset(url)) {
    event.respondWith(caches.open(ASSETS).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }

  if (req.mode === "navigate" && url.pathname.startsWith("/operator")) {
    event.respondWith((async () => {
      const c = await caches.open(PAGES);
      try {
        const res = await fetch(req);
        if (res.ok && !res.redirected) {
          c.put(url.pathname, res.clone());
          res.clone().text().then(cacheAssetsFor).catch(() => undefined);
        }
        return res;
      } catch {
        return (await c.match(url.pathname)) || (await c.match("/operator")) || new Response(
          "<!doctype html><meta name=viewport content='width=device-width'><body style='background:#0A2D23;color:#F6F3EA;font:18px system-ui;padding:24px'><h1>You're offline</h1><p>Open the app once with signal to download today's route.</p>",
          { headers: { "content-type": "text/html" } });
      }
    })());
  }
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "precache" && Array.isArray(data.urls)) {
    // Download the next jobs, and the scripts and styles those pages need, so they open and work without signal.
    event.waitUntil(precache(data.urls.filter((u) => typeof u === "string" && u.startsWith("/operator"))));
  }
  if (data.type === "clear") {
    // On sign-out: remove cached pages (they contain customer addresses and gate codes).
    event.waitUntil(caches.delete(PAGES));
  }
});

async function cacheAssetsFor(html) {
  const assets = await caches.open(ASSETS);
  const urls = [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])];
  await Promise.all(urls.map(async (u) => {
    if (await assets.match(u)) return;
    try { const r = await fetch(u); if (r.ok) await assets.put(u, r); } catch { /* next time */ }
  }));
}

async function precache(urls) {
  const pages = await caches.open(PAGES);
  await Promise.all(urls.map(async (u) => {
    try {
      const res = await fetch(u, { credentials: "same-origin", headers: { accept: "text/html" } });
      if (!res.ok || res.redirected) return;
      await pages.put(u, res.clone());
      await cacheAssetsFor(await res.text());
    } catch { /* offline: keep the previous copy */ }
  }));
}
