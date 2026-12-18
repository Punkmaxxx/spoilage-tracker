// Spoiled Rotten service worker — caches the app shell so both apps can open offline.
const CACHE_NAME = "spoiled-rotten-shell-v10";
const SHELL = [
  "/",
  "/landing.css",
  "/outbox.js",
  "/spoilage/",
  "/spoilage/style.css",
  "/spoilage/app.js",
  "/inventory/",
  "/inventory/style.css",
  "/inventory/app.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req);
    if (cached) {
      // Refresh the cache in the background when online.
      fetch(req).then((resp) => {
        if (resp && resp.ok) cache.put(req, resp.clone());
      }).catch(() => {});
      return cached;
    }
    try {
      const resp = await fetch(req);
      if (resp && resp.ok) cache.put(req, resp.clone());
      return resp;
    } catch (_) {
      return new Response("Offline and not cached.", {
        status: 503,
        headers: { "content-type": "text/plain" },
      });
    }
  })());
});
