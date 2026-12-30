// Service worker MaxFlix: cache só da casca do site. Nunca cacheia API, login,
// checkout nem URL de material (lista continua só pra assinante ativo).
const CACHE = "maxflix-v27-assistir-topo-fullscreen";
const SHELL = ["./", "./index.html", "./app.html", "./manifest.webmanifest",
  "./assets/style.css", "./assets/app.js", "./assets/config.js",
  "./assets/tmdb-cache.js", "./assets/hls.min.js", "./assets/icon-192.png", "./assets/icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) =>
    Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // rede direta
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
