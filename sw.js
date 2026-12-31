// Service worker MaxFlix: cache só da casca do site. Nunca cacheia API, login,
// checkout nem URL de material (lista continua só pra assinante ativo).
// v46: atualização forçada — rede sempre primeiro, sem HTTP cache velho do Pages.
const CACHE = "maxflix-v177-sem-destaque-filmes-series";
const SHELL = ["./", "./index.html", "./app.html", "./manifest.webmanifest",
  "./assets/style.css", "./assets/app.js", "./assets/config.js",
  "./assets/tmdb-cache.js", "./assets/tela-real.js", "./assets/icon-192.png", "./assets/icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (u) => {
      try {
        const r = await fetch(u, { cache: "reload" });
        if (r.ok) await c.put(u, r);
      } catch (_) { /* offline na instalação: segue sem travar */ }
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) =>
    Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // rede direta
  if (url.pathname.includes("/downloads/")) return; // APK: rede direta, nunca cache
  // Asset com ?v= (versao sobe a cada publicacao): cache primeiro e
  // revalida atras (stale-while-revalidate) — revisita abre na hora
  // sem risco de codigo velho, porque versao nova = URL nova.
  // HTML/navegacao: rede primeiro, como antes.
  const versioned = url.searchParams.has("v") &&
    /\.(?:js|css|png|svg|webmanifest)$/.test(url.pathname);
  if (versioned) {
    e.respondWith(caches.match(e.request).then((hit) => {
      const net = fetch(e.request).then((r) => {
        if (r.ok) { const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return r;
      }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  const fresh = e.request.mode === "navigate" || /\.(?:html|js|css|webmanifest)$/.test(url.pathname);
  e.respondWith(fetch(e.request, fresh ? { cache: "no-cache" } : undefined).then((r) => {
    if (r.ok) {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
    }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
