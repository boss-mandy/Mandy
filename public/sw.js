/* THE UTME ADVANTAGE — offline shell.
   Keeps the student app itself available without a connection, plus read-only
   learning data (dashboard, practice sets, library, results) so a student can
   keep practising offline. Exam submissions are never cached. */
const SHELL_CACHE = "utme-shell-v4";
const READ_CACHE = "utme-read-v4";
const SHELL = [
  "/",
  "/index.html",
  "/app.js",
  "/styles.css",
  "/offline.js",
  "/manifest.webmanifest",
];
const READ_PATHS = [
  "/api/dashboard",
  "/api/practice",
  "/api/bank",
  "/api/library",
  "/api/documents",
  "/api/exams",
  "/api/results",
  "/api/announcements",
  "/api/subjects",
  "/api/topics",
  "/api/content",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== SHELL_CACHE && k !== READ_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Administrator app: always live, never cached.
  if (url.pathname.startsWith("/admin") || url.pathname.startsWith("/api/admin")) return;

  if (url.pathname.startsWith("/api/")) {
    if (!READ_PATHS.some((p) => url.pathname === p || url.pathname.startsWith(p + "/") || url.pathname.startsWith(p + "?"))) return;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(READ_CACHE).then((c) => c.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const hit = await caches.match(request);
          if (hit) {
            const headers = new Headers(hit.headers);
            headers.set("X-UTME-Offline", "1");
            return new Response(await hit.blob(), { status: 200, headers });
          }
          return new Response(
            JSON.stringify({ offline: true, error: "You are offline. This section needs a connection." }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          );
        })
    );
    return;
  }

  // App shell: network first, fall back to the cached copy when offline.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && (request.mode === "navigate" || /\.(js|css|html|webmanifest)$/.test(url.pathname))) {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const hit = await caches.match(request);
        if (hit) return hit;
        const shell = await caches.match("/index.html");
        if (shell && request.mode === "navigate") return shell;
        return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
      })
  );
});
