/* Service worker: shell cache para abrir el panel sin red (datos van por IndexedDB/outbox). */
const CACHE = "sissa-shell-v3";
const PRECACHE = ["/", "/login", "/offline.html", "/manifest.webmanifest", "/icons/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      await Promise.all(
        PRECACHE.map(async (url) => {
          const res = await fetch(url, {
            cache: "reload",
            credentials: "same-origin",
            headers: url === "/login" ? { "x-sissa-precache": "1" } : {},
          });
          if (res.ok) await cache.put(url, res);
        }),
      );
      await self.skipWaiting();
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

async function matchCached(req) {
  const cache = await caches.open(CACHE);
  const exact = await cache.match(req);
  if (exact) return exact;
  const url = new URL(req.url);
  const byPath = await cache.match(url.pathname);
  if (byPath) return byPath;
  const keys = await cache.keys();
  const found = keys.find((cachedReq) => {
    try {
      return new URL(cachedReq.url).pathname === url.pathname;
    } catch {
      return false;
    }
  });
  return found ? cache.match(found) : undefined;
}

async function offlineFallback(req) {
  const cached = await matchCached(req);
  if (cached) return cached;
  const offline = await caches.match("/offline.html");
  if (offline) return offline;
  return new Response("Sin conexión. Abre una pantalla que ya hayas usado con internet.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

function shouldCache(res) {
  return res && res.ok && !res.redirected;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth")) return;

  const isRsc = req.headers.get("RSC") === "1" || url.searchParams.has("_rsc");

  if (req.mode === "navigate" || isRsc) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (shouldCache(res)) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => {
              c.put(req, copy.clone());
              c.put(url.pathname, copy);
            });
          }
          return res;
        })
        .catch(() => offlineFallback(req)),
    );
    return;
  }

  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".webmanifest") ||
    url.pathname === "/offline.html"
  ) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
            return res;
          }),
      ),
    );
  }
});
