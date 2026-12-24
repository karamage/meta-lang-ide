// Keeps the IDE working offline. Files under assets/ carry a content hash and
// never change; everything else is fetched fresh and falls back to the copy.
const CACHE = "meta-lang-ide-1";
const LIMIT = 60;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

async function keep(req, res) {
  if (!res.ok) return;
  const cache = await caches.open(CACHE);
  await cache.put(req, res);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - LIMIT)).map((k) => cache.delete(k)));
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const page = e.request.mode === "navigate";
  // Query strings select a project, not a different page.
  const key = page ? new Request(url.origin + url.pathname) : e.request;
  const fresh = async () => {
    const res = await fetch(e.request);
    e.waitUntil(keep(key, res.clone()));
    return res;
  };
  e.respondWith(
    url.pathname.includes("/assets/")
      ? caches.match(key).then((hit) => hit ?? fresh())
      : fresh().catch(async () => (await caches.match(key)) ?? Response.error()),
  );
});
