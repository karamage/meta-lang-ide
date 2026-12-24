// Keeps the IDE working offline from the first visit on. The build fills in the
// two placeholders, so every release is a new worker with its own complete cache.
const CACHE = "meta-lang-ide-__VERSION__";
const FILES = __FILES__;

// The same bytes answer every request for a path, whatever `Vary` says.
const kept = (req) => caches.match(req, { ignoreVary: true });

self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));

// Runs once no tab uses the previous release any more, so its files can go.
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("meta-lang-ide-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

self.addEventListener("fetch", (e) => {
  const { method, mode, url } = e.request;
  if (method !== "GET" || new URL(url).origin !== location.origin) return;
  // Hashed files never change. Everything else is fetched fresh while online.
  if (url.includes("/assets/")) e.respondWith(kept(e.request).then((hit) => hit ?? fetch(e.request)));
  else
    e.respondWith(
      // The query string selects a project, not a different page.
      fetch(e.request).catch(async () => (await kept(mode === "navigate" ? "./" : e.request)) ?? Response.error()),
    );
});
