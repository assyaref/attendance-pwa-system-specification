/* Attendance Pro — Service Worker
 * Strategy:
 *  - App shell & static assets: stale-while-revalidate (offline capable)
 *  - Face model files (CDN): cache-first (large, immutable weights)
 *  - Google Apps Script API: NETWORK ONLY — attendance must never be authenticated
 *    from cache; if offline the request fails and the app blocks the transaction.
 *  - Navigation fallback: /offline.html
 */
const VERSION = "attendance-pro-v1";
const SHELL_CACHE = `${VERSION}-shell`;
const MODEL_CACHE = `${VERSION}-models`;
const OFFLINE_URL = "/offline.html";

const SHELL_ASSETS = ["/", OFFLINE_URL, "/manifest.webmanifest", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.allSettled(SHELL_ASSETS.map((a) => cache.add(new Request(a, { cache: "reload" }))));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});

const isModelAsset = (url) =>
  /cdn\.jsdelivr\.net\/.*face-api/.test(url) || /model\/.*(json|bin)$/.test(url.pathname);

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // POST = API RPC: always network, never cached

  const url = new URL(req.url);

  // Google Apps Script / Sheets: never serve from cache
  if (/script\.google\.com|googleapis\.com|spreadsheet/.test(url.href)) {
    event.respondWith(
      fetch(req).catch(
        () =>
          new Response(
            JSON.stringify({ ok: false, error: "OFFLINE — absensi tidak dapat disahkan tanpa koneksi." }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          )
      )
    );
    return;
  }

  // Model weights: cache-first
  if (isModelAsset(url)) {
    event.respondWith(
      caches.open(MODEL_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  // Same-origin shell: stale-while-revalidate with offline navigation fallback
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const hit = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && (res.type === "basic" || res.type === "cors")) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);
      if (hit) {
        void network;
        return hit;
      }
      const fresh = await network;
      if (fresh) return fresh;
      if (req.mode === "navigate") {
        const offline = await cache.match(OFFLINE_URL);
        if (offline) return offline;
      }
      return new Response("Offline", { status: 503 });
    })
  );
});
