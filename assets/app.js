"use strict";
/* MAXFLIX TV SPA — rotas hash, player, catálogo, checkout MP.
   Backend: Supabase (Auth/RLS/Edge Functions). Preço travado no servidor. */
const cfg = window.MAXFLIX_CONFIG || {};
const supa = window.supabase?.createClient
  ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey)
  : { auth: { getUser: async () => ({ data: { user: null } }),
        signInWithPassword: async () => ({ error: { message: "Serviço indisponível agora." } }),
        signUp: async () => ({ error: { message: "Serviço indisponível agora." } }),
        signOut: async () => {}, resetPasswordForEmail: async () => {} },
      from: () => { const q = { select: () => q, eq: () => q, order: () => q,
        single: async () => ({ data: null }), insert: async () => ({ error: { message: "indisponível" } }),
        update: () => ({ eq: async () => ({}) }),
        then: (res) => res({ data: null, error: { message: "indisponível" } }) }; return q; },
      functions: { invoke: async () => ({ data: null, error: { message: "indisponível" } }) } };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateBR = (d) => d ? new Date(d).toLocaleDateString("pt-BR") : "—";
/* localStorage sem estourar: quota cheia nunca derruba importação/checkout.
   Relatório de importação é salvo enxuto (resumo + itens cortados); o
   relatório completo fica no banco (import_reports/import_items). */
function safeSetLocal(key, value) {
  try { localStorage.setItem(key, value); return true; }
  catch { return false; }
}
try { const oldReport = localStorage.getItem("maxflix_last_import_report");
  if (oldReport && oldReport.length > 600000)
    localStorage.removeItem("maxflix_last_import_report"); } catch {}
function saveImportReport(report) {
  const slimItem = (i) => ({ name: String(i.name || "").slice(0, 80),
    category: String(i.category || "").slice(0, 80),
    logo_url: String(i.logo_url || "").slice(0, 160),
    status: i.status, availability: i.availability || "",
    reason: String(i.reason || "").slice(0, 100) });
  const base = { ...report }; delete base.items;
  for (const cap of [300, 100, 0]) {
    const slim = { ...base, items: (report.items || []).slice(0, cap).map(slimItem),
      items_truncated: (report.items || []).length > cap };
    if (safeSetLocal("maxflix_last_import_report", JSON.stringify(slim))) return true;
  }
  try { localStorage.removeItem("maxflix_last_import_report"); } catch {}
  return false;
}
let user = null, profile = null, subscription = null, catalog = [], hls = null, plans = [];
let pendingSearch = ""; // busca do topo, aplicada na guia de destino

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 3800); }
async function fn(name, body = {}) {
  const { data, error } = await supa.functions.invoke(name, { body });
  if (error) {
    // functions.invoke esconde o corpo do erro ("non-2xx status code");
    // o motivo real (forbidden/save_failed/...) vem em error.context.
    let detail = "";
    const httpStatus = error.context?.status;
    try { const j = await error.context?.json();
      if (j?.error) detail = j.error + (j.reason ? "/" + j.reason : "")
        + (j.detail ? ": " + j.detail : "")
        + (j.code ? " (" + j.code + ")" : "")
        + (j.mp_status ? " MP " + j.mp_status : "")
        + (j.mp_code ? " [" + j.mp_code + "]" : "")
        + (j.mp_message ? ": " + j.mp_message : ""); } catch { /* sem corpo JSON */ }
    if (!detail && httpStatus) detail = name + " respondeu HTTP " + httpStatus +
      (httpStatus >= 500 ? " (falha no servidor; tente de novo em instantes)" : "");
    const err = new Error(detail || error.message || name);
    err.httpStatus = httpStatus; throw err;
  }
  return data;
}
const withTimeout = (promise, ms, label = "timeout") => Promise.race([promise,
  new Promise((_, r) => setTimeout(() => r(new Error(label)), ms))]);
// Busca sem travar: espera parar de digitar p/ redesenhar lista grande.
const debounce = (fn2, ms = 250) => { let t = null;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn2(...a), ms); }; };
/* Setinhas nas trilhas (30/12 21:51: "setinha para ve os outros
   filmes e series"). Toda .rail (addons, vitrine, home, plataformas,
   similares) ganha < > nas laterais: rola quase uma tela por clique,
   some no comeco/fim e so aparece se tiver mais capa escondida.
   MutationObserver cobre trilha que nasce depois (catalogo async). */
function enhanceRail(rail) {
  if (!rail || rail.dataset.railArrows || rail.classList.contains("embed-rail")) return;
  rail.dataset.railArrows = "1";
  const wrap = document.createElement("div"); wrap.className = "rail-wrap";
  rail.parentNode.insertBefore(wrap, rail); wrap.appendChild(rail);
  const mk = (dir, label) => { const b = document.createElement("button");
    b.type = "button"; b.className = "rail-arrow " + (dir < 0 ? "rail-prev" : "rail-next");
    b.textContent = dir < 0 ? "\u2039" : "\u203a"; b.setAttribute("aria-label", label);
    b.onclick = () => rail.scrollBy({ left: dir * Math.max(320, rail.clientWidth * 0.85),
      behavior: "smooth" });
    wrap.appendChild(b); return b; };
  const prev = mk(-1, "Ver anteriores"), next = mk(1, "Ver pr\u00f3ximos");
  const sync = () => { const max = rail.scrollWidth - rail.clientWidth;
    wrap.classList.toggle("has-overflow", max > 8);
    prev.disabled = max <= 8 || rail.scrollLeft <= 4;
    next.disabled = max <= 8 || rail.scrollLeft >= max - 4; };
  rail.addEventListener("scroll", () => requestAnimationFrame(sync), { passive: true });
  if (window.ResizeObserver) new ResizeObserver(sync).observe(rail);
  requestAnimationFrame(sync); setTimeout(sync, 600);
}
function enhanceRails(root = document) {
  if (root.querySelectorAll) root.querySelectorAll(".rail").forEach(enhanceRail);
}
if (typeof MutationObserver !== "undefined")
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes)
    if (n.nodeType === 1) { if (n.classList?.contains("rail")) enhanceRail(n);
      enhanceRails(n); } }).observe(document.documentElement,
      { childList: true, subtree: true });
/* Perfil do aparelho (otimizacao 30/12): PC modesto/celular/Smart TV
   com pouca RAM/CPU, economia de dados ou conexao lenta ganha buffer
   menor, teto de qualidade menor e sem blur/animacao (html.low-end).
   Decodificacao continua por hardware (MSE/nativo do navegador). */
const perfProfile = (() => {
  const nav = typeof navigator !== "undefined" ? navigator : {};
  const conn = nav.connection || {};
  const slow = !!conn.saveData || /(^|-)2g$/.test(conn.effectiveType || "");
  const lowEnd = slow || (nav.deviceMemory && nav.deviceMemory <= 4) ||
    (nav.hardwareConcurrency && nav.hardwareConcurrency <= 4);
  if (lowEnd && typeof document !== "undefined")
    document.documentElement.classList.add("low-end");
  return { lowEnd: !!lowEnd, slow,
    startHeight: lowEnd ? 480 : 720,
    startBitrate: lowEnd ? 1500000 : 3500000,
    maxHeight: lowEnd ? 720 : 1080,
    bufferGoal: lowEnd ? 12 : 20,
    abrEstimate: lowEnd ? 1200000 : 2500000 };
})();
// hls.min.js (406 KB) só baixa quando alguém dá play — fora do caminho
// da abertura da página (antes carregava em toda visita, até na home).
let hlsLibPromise = null;
function ensureHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (!hlsLibPromise) hlsLibPromise = new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "assets/hls.min.js?v=20261230canais1";
    el.onload = () => resolve(window.Hls);
    el.onerror = () => { hlsLibPromise = null; reject(new Error("hls_load")); };
    document.head.appendChild(el);
  });
  return hlsLibPromise;
}

/* ===== Player universal (30/12 21:26) =====
   Auditoria do player anterior: so Hls.js + nativo. DASH (.mpd) e
   .ts/.flv direto caiam no video nativo e morriam no Chrome/Edge/
   Firefox; erro era generico ("indisponivel") e fonte viva era
   declarada morta. Agora: detecta o formato real, tenta os motores
   compativeis em cadeia na MESMA url (HLS.js -> Shaka -> nativo;
   DASH -> Shaka; MPEG-TS -> MPEGTS.js; arquivo -> nativo; sem
   extensao -> HLS -> MPEGTS -> nativo) e so depois troca de rota/
   fonte. Bibliotecas baixam sob demanda (lazy), igual ao Hls.js.
   Nenhum motor contorna CORS/mixed content: isso continua sendo
   proxy assinado (sem instalar nada) ou extensao/APK. */
const lazyLib = (get, src) => {
  let promise = null;
  return () => {
    if (get()) return Promise.resolve(get());
    if (!promise) promise = new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.onload = () => get() ? resolve(get()) : reject(new Error("lib_load"));
      el.onerror = () => { promise = null; reject(new Error("lib_load")); };
      document.head.appendChild(el);
    });
    return promise;
  };
};
/* Inicio rapido (30/12 22:28: "adianta o player... demorando muito
   para iniciar"): a biblioteca HLS (406 KB) baixava so no clique do
   play e somava na espera. Agora ela pre-carrega no tempo ocioso
   (sem saveData/2G) e na intencao (passar o mouse/focar/tocar num
   botao de assistir, episodio ou canal) -- no clique ja esta pronta.
   Shaka/MPEGTS continuam sob demanda (formato raro, lib pesada). */
function preloadPlayerLib() { if (!perfProfile.slow) ensureHls().catch(() => {}); }
if (typeof window !== "undefined") {
  const idle = window.requestIdleCallback
    || ((cb) => setTimeout(cb, 2500));
  idle(preloadPlayerLib, { timeout: 4000 });
  const intent = (e) => {
    if (e.target?.closest?.("[data-addon-stream],[data-cat-id],"
        + ".tv-row,.episode-row,.cine-btn"))
      preloadPlayerLib();
  };
  document.addEventListener("pointerover", intent, { passive: true });
  document.addEventListener("focusin", intent);
  document.addEventListener("pointerdown", intent, { passive: true });
}
const ensureShaka = lazyLib(() => window.shaka,
  "https://cdn.jsdelivr.net/npm/shaka-player@4.10.9/dist/shaka-player.compiled.js");
const ensureMpegts = lazyLib(() => window.mpegts,
  "https://cdn.jsdelivr.net/npm/mpegts.js@1.7.3/dist/mpegts.js");
// Formato real pela URL; type do servidor so decide quando a URL nao
// diz (proxy assinado esconde a extensao: type hls/stream = playlist).
function detectStreamFormat(url, type) {
  const u = String(url || "");
  // Embed oficial (iframe do fornecedor): type explicito ou URL de
  // incorporacao conhecida/generica HTTPS sem extensao de stream.
  // Pagina comum NAO vira embed: so /embed/, /player/ e hosts oficiais.
  if (type === "embed" || type === "iframe") return "embed";
  if (/^https:\/\//i.test(u)
      && !/\.(m3u8|mpd|mp4|mkv|webm|mov|avi|ts|flv)($|\?)/i.test(u)
      && (/^https:\/\/(www\.)?(youtube(-nocookie)?\.com\/embed\/|youtu\.be\/|player\.vimeo\.com\/video\/|vimeo\.com\/\d+|(geo\.)?dailymotion\.com\/(embed|video)\/|player\.twitch\.tv\/|open\.spotify\.com\/embed\/)/i.test(u)
        || /\/(embed|player)(\/|$|\?)/i.test(u.split("?")[0])))
    return "embed";
  if (/\.mpd($|\?)/i.test(u) || /[?&](format|type)=mpd/i.test(u)) return "dash";
  if (/\.m3u8($|\?)/i.test(u) || /[?&](format|type)=m3u8/i.test(u)) return "hls";
  if (/\.(ts|m2ts|flv)($|\?)/i.test(u)) return "mpegts";
  if (/\.(mp4|webm|mov|m4v|ogv|ogg)($|\?)/i.test(u)) return "file";
  if (type === "dash" || type === "mpegts" || type === "file") return type;
  if (type === "hls") return "hls";
  return "stream"; // sem extensao: tenta HLS, depois MPEG-TS, depois nativo
}
/* ===== Compatibilidade desktop (30/12 22:52) =====
   Celular/TV tocavam e o navegador Windows falhava: a cadeia de
   motores era fixa, sem olhar o que o navegador realmente decodifica.
   No Windows isso morde: Chrome/Edge sem a extensao HEVC nao decodam
   H.265, Firefox nao tem H.265 nem HLS nativo, e autoplay com som
   barrado era dado como "tocando" (tela preta pausada). Agora o
   player detecta os recursos uma vez (MediaSource, H.264/H.265/AAC
   via canPlayType + MediaSource.isTypeSupported, aceleracao por
   hardware via mediaCapabilities.decodingInfo, politica de autoplay)
   e monta a cadeia so com motor viavel naquele navegador. Mobile
   nao muda: Android Chrome tem MSE -> HLS.js primeiro, igual antes;
   iOS sem MSE util -> nativo primeiro, igual antes. */
let playerCapsCache = null;
function playerCapabilities(video) {
  if (playerCapsCache) return playerCapsCache;
  const nav = typeof navigator !== "undefined" ? navigator : {};
  const win = typeof window !== "undefined" ? window : {};
  const v = video || (typeof document !== "undefined"
    ? document.createElement("video") : null);
  const can = (t) => { try { return !!(v && v.canPlayType
    && v.canPlayType(t)); } catch { return false; } };
  const mseType = (t) => { try { return !!(win.MediaSource
    && win.MediaSource.isTypeSupported
    && win.MediaSource.isTypeSupported(t)); } catch { return false; } };
  const mse = !!win.MediaSource;
  const caps = {
    mse,
    managedMse: !!win.ManagedMediaSource,
    nativeHls: can("application/vnd.apple.mpegurl"),
    h264: can('video/mp4; codecs="avc1.640028"')
      || mseType('video/mp4; codecs="avc1.640028"'),
    hevc: can('video/mp4; codecs="hev1.1.6.L93.B0"')
      || can('video/mp4; codecs="hvc1.1.6.L93.B0"')
      || mseType('video/mp4; codecs="hev1.1.6.L93.B0"')
      || mseType('video/mp4; codecs="hvc1.1.6.L93.B0"'),
    aac: can('audio/mp4; codecs="mp4a.40.2"')
      || mseType('audio/mp4; codecs="mp4a.40.2"'),
    mp4: can("video/mp4"),
    // Firefox expoe a politica; Chrome/Edge nao: "unknown" e o
    // tryPlay trata NotAllowedError na hora (muted -> gesto).
    autoplay: (() => { try {
      return nav.getAutoplayPolicy
        ? nav.getAutoplayPolicy("mediaelement") : "unknown";
    } catch { return "unknown"; } })(),
    desktop: /Windows|Macintosh|X11|Linux x86_64/i.test(nav.userAgent || "")
      && !/Android|iPhone|iPad/i.test(nav.userAgent || ""),
    windows: /Windows/i.test(nav.userAgent || ""),
    hwH264: null, hwHevc: null, // decodingInfo resolve async, abaixo
  };
  playerCapsCache = caps;
  // Aceleracao por hardware: powerEfficient+smooth em 1080p. Nao
  // bloqueia o play; quando resolve, so orienta preferencia de codec
  // (HEVC so entra na frente se o hardware decoda sem suar).
  const probe = (codec, key) => {
    try {
      nav.mediaCapabilities?.decodingInfo?.({ type: "media-source",
        video: { contentType: `video/mp4; codecs="${codec}"`,
          width: 1920, height: 1080, bitrate: 8000000, framerate: 30 } })
        .then((r) => { caps[key] = !!(r && r.supported
          && r.smooth && r.powerEfficient); })
        .catch(() => { caps[key] = false; });
    } catch { caps[key] = false; }
  };
  probe("avc1.640028", "hwH264");
  if (caps.hevc) probe("hev1.1.6.L93.B0", "hwHevc");
  else caps.hwHevc = false;
  return caps;
}
// Codec de um nivel/fonte e decodavel neste navegador? Sem info de
// codec, nao barra (fonte pode ser H.264 sem declarar).
function codecPlayable(codecs, caps) {
  const c = String(codecs || "").toLowerCase();
  if (!c) return true;
  if (/(hev1|hvc1|hevc)/.test(c)) return !!caps?.hevc;
  if (/(avc1|avc3|h264)/.test(c)) return caps?.h264 !== false;
  return true;
}
// Motores em ordem por formato E pelo que o navegador suporta.
// Motor MSE (HLS.js/Shaka/MPEGTS) sem MediaSource nem entra na fila:
// era espera queimada no desktop sem MSE util. Safari/iOS toca HLS
// nativo melhor que MSE: nativo primeiro so la.
function engineChain(format, video, caps) {
  const nativeHls = caps ? !!caps.nativeHls
    : !!video?.canPlayType?.("application/vnd.apple.mpegurl");
  const mse = caps ? !!caps.mse
    : typeof window !== "undefined" && !!window.MediaSource;
  const mseEngines = (list) => mse ? list
    : list.filter((e) => e === "native" || e === "embed");
  switch (format) {
    case "embed": return ["embed"]; // iframe oficial, sem motor MSE
    case "dash": return mseEngines(["shaka", "native"]);
    case "mpegts": return mseEngines(["mpegts", "hls", "native"]);
    case "file": return mseEngines(["native", "shaka"]);
    case "hls": return nativeHls && !mse
      ? ["native"] : mseEngines(["hls", "shaka", "native"]);
    default: return mseEngines(["hls", "mpegts", "shaka", "native"]);
  }
}
// Diagnostico separado: manifesto x segmento x codec x CORS x HTTPS
// (mixed content) x autenticacao x rede. Serve p/ log e p/ decidir
// recuperacao; a tela continua simples p/ o cliente.
function diagnosePlaybackError(err, url) {
  const u = String(url || "");
  if (/^http:/i.test(u) && typeof location !== "undefined" &&
      location.protocol === "https:")
    return { kind: "https", detail: "mixed-content" };
  const status = Number(err?.status || err?.code || err?.response?.code || 0);
  const text = String(err?.details || err?.message || err?.type || err || "");
  if (status === 401 || status === 403 || /unauthor|forbidden/i.test(text))
    return { kind: "autenticacao", detail: String(status || text) };
  if (/MANIFEST|manifest|playlist|levelLoad|MPD|DASH/i.test(text) &&
      !/segment|frag/i.test(text))
    return { kind: "manifesto", detail: text };
  if (/FRAG|segment|chunk|initSegment/i.test(text))
    return { kind: "segmento", detail: text };
  if (/codec|BUFFER_APPEND|MEDIA_ERR_DECODE|decode|not supported|unsupported/i.test(text))
    return { kind: "codec", detail: text };
  if (/cors|cross-origin|Failed to fetch|NetworkError/i.test(text) && !status)
    return { kind: "cors", detail: text };
  if (status >= 400) return { kind: "rede", detail: "HTTP " + status };
  return { kind: "rede", detail: text || "desconhecido" };
}
let universalEngine = null; // motor vivo (hls/shaka/mpegts) p/ controles
/* ===== Embed Player (30/12 22:37) =====
   Player incorporavel AUTORIZADO do fornecedor em iframe, dentro da
   interface MaxFlix (filme/serie/anime de addon e canal de TV com
   incorporacao oficial). So carrega no clique em assistir, UM iframe
   por vez (o anterior e destruido), tela cheia do conteiner e layout
   16/9 responsivo. Respeita a permissao do fornecedor: sandbox +
   referrerpolicy, sem extrair stream, sem contornar bloqueio de
   incorporacao (X-Frame-Options/CSP dele continua valendo -- se ele
   bloquear, a fonte falha e o player tenta a proxima). So HTTPS de
   incorporacao oficial; pagina comum/stream/arquivo nao entra. */
let activeEmbed = null; // { frame, video } -- nunca dois players juntos
function validEmbedPlayerUrl(raw) {
  let u; try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || host === "localhost"
      || host.endsWith(".local") || /^\d+\.\d+\.\d+\.\d+$/.test(host))
    return null;
  if (/\.(m3u8|mpd|mp4|mkv|webm|mov|avi|ts|flv)($|\?)/i
      .test(u.pathname + u.search)) return null;
  const bare = host.replace(/^www\./, "");
  const yt = bare === "youtube.com" || bare === "youtube-nocookie.com"
    ? (u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{6,})/)?.[1]
       || u.searchParams.get("v"))
    : bare === "youtu.be" ? u.pathname.slice(1).split("/")[0] : null;
  if (yt && /^[\w-]{6,}$/.test(yt))
    return "https://www.youtube-nocookie.com/embed/" + yt;
  if (bare === "vimeo.com") {
    const id = u.pathname.match(/^\/(\d+)/)?.[1];
    if (id) return "https://player.vimeo.com/video/" + id;
  }
  const hosts = ["youtube.com", "youtube-nocookie.com",
    "player.vimeo.com", "dailymotion.com", "geo.dailymotion.com",
    "player.twitch.tv", "open.spotify.com"];
  if (!hosts.includes(host) && !/\/(embed|player)(\/|$|\?)/i.test(u.pathname))
    return null;
  for (const k of [...u.searchParams.keys()])
    if (/^(utm_|si$|feature$|ref$|fbclid$|gclid$)/i.test(k))
      u.searchParams.delete(k);
  u.hash = "";
  return u.toString();
}
function destroyEmbedPlayer() {
  if (!activeEmbed) return;
  const { frame, video } = activeEmbed; activeEmbed = null;
  try { frame.src = "about:blank"; } catch {}
  frame.remove();
  if (video?.isConnected) video.style.display = "";
}
function mountEmbedPlayer(video, url, opts = {}) {
  return new Promise((resolve, reject) => {
    const src = validEmbedPlayerUrl(url);
    if (!src || !video) return reject(Object.assign(
      new Error("embed_invalido"), { diagnosis: { kind: "embed" } }));
    destroyUniversalEngine(); // mata motor MSE e o embed anterior
    try { video.pause(); video.removeAttribute("src"); } catch {}
    const wrap = video.closest(".player-wrap") || video.parentElement;
    if (!wrap) return reject(new Error("embed_sem_conteiner"));
    wrap.querySelector(".universal-controls")?.remove();
    const seek = wrap.querySelector(".seekbar"); if (seek) seek.hidden = true;
    video.style.display = "none";
    const frame = document.createElement("iframe");
    frame.className = "embed-frame embed-player-frame";
    frame.title = opts.title || "Player incorporado";
    frame.loading = "eager"; // so nasce no clique em assistir
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.setAttribute("sandbox",
      "allow-scripts allow-same-origin allow-presentation allow-forms allow-popups");
    frame.setAttribute("allow",
      "accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen");
    frame.allowFullscreen = true;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return; settled = true;
      if (activeEmbed?.frame === frame) destroyEmbedPlayer();
      reject(Object.assign(new Error("embed_timeout"),
        { diagnosis: { kind: "embed", detail: "sem carregar" } }));
    }, opts.timeoutMs || 15000);
    frame.onload = () => { if (settled) return; settled = true;
      clearTimeout(timer); opts.onRoute?.("embed"); resolve(); };
    frame.onerror = () => { if (settled) return; settled = true;
      clearTimeout(timer);
      if (activeEmbed?.frame === frame) destroyEmbedPlayer();
      reject(Object.assign(new Error("embed_erro"),
        { diagnosis: { kind: "embed" } })); };
    activeEmbed = { frame, video };
    universalEngine = { kind: "embed", destroy: destroyEmbedPlayer };
    wrap.appendChild(frame);
    frame.src = src; // carrega so agora (clique), nunca na listagem
  });
}
function destroyUniversalEngine() {
  const eng = universalEngine; universalEngine = null;
  if (eng?.kind === "embed") destroyEmbedPlayer();
  else { try { eng?.destroy?.(); } catch {} destroyEmbedPlayer(); }
  if (hls) { hls.destroy(); hls = null; }
}
/* Controles universais: qualidade / audio / legenda / tela cheia,
   alimentados pelo motor que estiver tocando. So aparecem opcoes
   que a fonte realmente tem (>1 qualidade/audio, legenda presente). */
const LANG_NAMES = { por: "Português", pt: "Português", "pt-br": "Português",
  pob: "Português", eng: "Inglês", en: "Inglês", spa: "Espanhol",
  es: "Espanhol", jpn: "Japonês", ja: "Japonês", kor: "Coreano",
  ko: "Coreano", fra: "Francês", fre: "Francês", fr: "Francês",
  deu: "Alemão", ger: "Alemão", de: "Alemão", ita: "Italiano",
  it: "Italiano", rus: "Russo", ru: "Russo", zho: "Chinês",
  chi: "Chinês", zh: "Chinês", ara: "Árabe", ar: "Árabe",
  hin: "Hindi", hi: "Hindi", tur: "Turco", tr: "Turco" };
const langName = (code) => {
  const c = String(code || "").trim().toLowerCase().replace("_", "-");
  return LANG_NAMES[c] || LANG_NAMES[c.split("-")[0]] || "";
};
const isPtLang = (code) => /^(por|pt|pob)(-|_|$)/i.test(String(code || "").trim());
function trackName(t, i) {
  const clean = (v) => { const s = String(v || "").trim();
    return s && !/undefined|null/i.test(s) ? s : ""; };
  const name = clean(t?.name) || clean(t?.label);
  const lang = langName(t?.lang || t?.language);
  if (name && lang && !name.toLowerCase().includes(lang.toLowerCase()))
    return lang + " · " + name;
  return name || lang || "Faixa " + (i + 1);
}
function mountUniversalControls(video, api) {
  const wrap = video.closest(".player-wrap") || video.parentElement;
  if (!wrap || !api) return;
  wrap.querySelector(".universal-controls")?.remove();
  const bar = document.createElement("div");
  bar.className = "universal-controls";
  const mk = (label, options, value, onPick, min = 2) => {
    if (!options || options.length < min) return;
    const sel = document.createElement("select");
    sel.setAttribute("aria-label", label); sel.title = label;
    sel.innerHTML = options.map(o =>
      `<option value="${esc(String(o.value))}">${esc(o.label)}</option>`).join("");
    sel.value = String(value);
    sel.onchange = () => onPick(sel.value);
    bar.appendChild(sel);
  };
  mk("Qualidade", api.qualities?.(), api.quality?.() ?? -1,
    v => api.setQuality?.(Number(v)));
  mk("Áudio", api.audios?.(), api.audio?.() ?? 0,
    v => api.setAudio?.(v), 1);
  const subs = api.subtitles?.() || [];
  if (subs.length) mk("Legenda",
    [{ value: "", label: "Legenda: desligada" }, ...subs],
    api.subtitle?.() ?? "", v => api.setSubtitle?.(v));
  const fs = document.createElement("button");
  fs.type = "button"; fs.textContent = "⛶"; fs.title = "Tela cheia";
  fs.setAttribute("aria-label", "Tela cheia");
  fs.onclick = () => {
    const target = video.closest(".stream-player-box") || wrap;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else (target.requestFullscreen?.() || video.webkitEnterFullscreen?.())
      ?.catch?.(() => {});
  };
  bar.appendChild(fs);
  if (bar.children.length > 1) wrap.appendChild(bar);
}
const FALLBACK_PLANS = [
  { id: "mensal", name: "Mensal", price_cents: 999, reseller_price_cents: 1899, min_reseller_price_cents: 1665, duration_months: 1 },
  { id: "trimestral", name: "Trimestral", price_cents: 2690, reseller_price_cents: 4999, min_reseller_price_cents: 4484, duration_months: 3 },
  { id: "semestral", name: "Semestral", price_cents: 4990, reseller_price_cents: 8999, min_reseller_price_cents: 8317, duration_months: 6 },
  { id: "anual", name: "Anual", price_cents: 8990, reseller_price_cents: 15999, min_reseller_price_cents: 14984, duration_months: 12 },
];
// Guia do vendedor: revendedor aprovado define o próprio preço por plano
// no painel dele, nunca abaixo do piso (mensal a partir de R$ 16,65), pra
// parte da MaxFlix (60%) nunca ficar abaixo da base. Cada
// venda pelo link dele divide 40% revendedor / 60% dono; os 40% nascem
// pendentes e são repassados no Pix todo último dia do mês. Sem preço
// próprio salvo, vale o sugerido (reseller_price_cents). Cliente que
// compra pelo link vira cliente MaxFlix, no nome dele.
let refPrices = {}; // preços públicos do revendedor do ?ref= (view mínima)
// Piso do revendedor: menor preço em que os 60% da MaxFlix ainda são a
// base (mensal R$ 16,65). Abaixo disso não vale, nem vindo do banco.
const resellerFloor = (p) => p.min_reseller_price_cents ||
  FALLBACK_PLANS.find(x => x.id === p.id)?.min_reseller_price_cents ||
  Math.ceil(p.price_cents * 100 / 60);
const validRefPrice = (p, c) => Number.isInteger(Number(c)) &&
  Number(c) >= resellerFloor(p) && Number(c) <= 99900;
const resellerPrice = (p) => validRefPrice(p, refPrices[p.id])
  ? Number(refPrices[p.id])
  : (p.reseller_price_cents
    || FALLBACK_PLANS.find(x => x.id === p.id)?.reseller_price_cents || p.price_cents);
const resellerProfit = (p) => Math.round(resellerPrice(p) * 40 / 100);
const ownerShare = (p) => resellerPrice(p) - resellerProfit(p);
const refCode = () => localStorage.getItem("maxflix_ref") || "";
const viaReseller = () => /^[a-z0-9-]{3,30}$/.test(refCode());
const chargePrice = (p) => viaReseller() ? resellerPrice(p) : p.price_cents;
async function loadRefPrices() {
  if (!viaReseller()) return;
  try {
    let data = null;
    try {
      ({ data } = await supa.from("reseller_public_prices")
        .select("code,prices").eq("code", refCode()).maybeSingle());
    } catch { /* CDN do Supabase fora: tenta REST direto abaixo */ }
    if (!data?.prices && cfg.supabaseUrl && cfg.supabaseAnonKey) {
      const r = await fetch(cfg.supabaseUrl +
        "/rest/v1/reseller_public_prices?select=code,prices&code=eq." +
        encodeURIComponent(refCode()),
        { headers: { apikey: cfg.supabaseAnonKey,
          Authorization: "Bearer " + cfg.supabaseAnonKey } });
      if (r.ok) data = (await r.json())?.[0] || null;
    }
    if (data?.code === refCode() && data?.prices) { refPrices = data.prices;
      if (["inicio","planos","checkout","tv","revendedores"].includes(route())) render(); }
  } catch { /* sem preços públicos: arte mostra o direto, servidor decide */ }
}
// Repasse do lucro: todo último dia do mês, no Pix cadastrado.
const nextPayoutDate = (now = new Date()) =>
  new Date(now.getFullYear(), now.getMonth() + 1, 0);
function resellerGuideTable() {
  return `<div class="compare"><table><tr><th>Plano</th><th>Preço mínimo de venda</th>
    <th>Preço sugerido de venda</th><th>Sua parte (40%)</th><th>MaxFlix (60%)</th></tr>
    ${FALLBACK_PLANS.map(p => `<tr><td>${esc(p.name)}</td><td><b>${money(resellerFloor(p))}</b></td>
      <td><b>${money(p.reseller_price_cents)}</b></td><td class="ok"><b>${money(Math.round(p.reseller_price_cents * 40 / 100))}</b></td><td>${money(p.reseller_price_cents - Math.round(p.reseller_price_cents * 40 / 100))}</td></tr>`).join("")}
    </table></div>
    <p class="fine"><b>Você coloca o preço que quiser</b> no seu painel, a partir do preço mínimo de cada plano
    (mensal a partir de ${money(1665)} — sua parte é 40%). De cada venda pelo seu link, <b>40% é seu</b> e <b>60% é da MaxFlix</b>.
    Sem promessa de ganho: você ganha quando vende pelo seu link.
    Exemplo: mensal a ${money(1899)} — você recebe ${money(760)} e a MaxFlix ${money(1139)}, seu saldo é repassado
    no Pix cadastrado todo <b>último dia do mês</b>. Quem compra vira <b>cliente MaxFlix</b>, no nome dele.</p>`;
}
plans = FALLBACK_PLANS;
async function loadPlans() {
  try {
    const q = supa.from("plans").select("*").eq("enabled", true).order("duration_months");
    const { data, error } = await Promise.race([q,
      new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 4000))]);
    if (!error && Array.isArray(data) && data.length) plans = data;
  } catch { /* fallback local: planos aparecem sempre */ }
  if (["inicio","planos","tv"].includes(route())) render();
}
const planById = (id) => plans.find(p => p.id === id) || FALLBACK_PLANS.find(p => p.id === id);
// Conta com acesso ativo/vitalicio nao vai pra pagamento (dono
// 31/12 21:37: Admin Vitalicio clicava QUERO ASSINAR e caia no
// checkout). Vale pra qualquer assinante ativo; preco e fluxo de
// quem nao assina intactos.
const hasActiveAccess = () => isAdmin() || activeSub();
const accessLabel = () => isAdmin() ||
    (subscription?.expires_at &&
     new Date(subscription.expires_at).getFullYear() > 2100)
  ? "Você já tem acesso vitalício"
  : "Você já tem acesso ativo até " +
    new Date(subscription.expires_at).toLocaleDateString("pt-BR");
function planCard(p) {
  const price = chargePrice(p);
  const per = Math.round(price / p.duration_months);
  const save = (viaReseller() ? resellerPrice(FALLBACK_PLANS[0]) : 999) * p.duration_months - price;
  const entry = p.duration_months === 1;
  return `<article class="plan ${entry ? "featured" : ""}" data-plan-card="${esc(p.id)}" role="button" tabindex="0" aria-label="Assinar plano ${esc(p.name)}">
    ${entry ? '<span class="ribbon">Mais escolhido para começar</span>' : save > 0 ? `<span class="ribbon soft">Economize ${money(save)}</span>` : ""}
    <h3>${esc(p.name)}</h3><div class="price">${money(price)}</div>${viaReseller() ? '<p class="fine">Preço pelo link do revendedor</p>' : ""}
    <p>${p.duration_months} ${p.duration_months > 1 ? "meses" : "mês"} de acesso</p>
    <p class="per">Equivalente a ${money(per)} por mês</p>
    ${save > 0 ? `<p class="save">Economia de ${money(save)}</p>` : ""}
    <ul class="plan-includes">
      <li>TV, filmes, séries e animes da lista autorizada</li>
      <li>Celular, TV, computador e site com a mesma conta</li>
      <li>Teste grátis de 1 hora antes de pagar</li>
      <li>Pagou no Pix, libera sozinho em instantes</li>
      <li>Renovação manual, sem cobrança surpresa</li>
    </ul>
    ${entry && !viaReseller() ? `<p class="fine plan-pix-note">No Pix pelo Mercado Pago: pagou, o acesso libera sozinho em instantes, sem mandar comprovante. Cadastro só nesta hora, pra assinatura ficar na sua conta.</p>` : ""}
    ${hasActiveAccess()
      ? `<p class="fine ok"><b>✅ ${accessLabel()}</b></p>
         <button class="btn" disabled aria-disabled="true">Você já tem acesso</button>`
      : `<button class="btn" data-plan="${esc(p.id)}">${entry && !viaReseller() ? "Quero 30 dias por R$ 9,99" : "QUERO ASSINAR"}</button>`}</article>`;
}
function bindPlans(root = document) {
  root.querySelectorAll("[data-plan]").forEach(b =>
    b.onclick = (e) => { e.stopPropagation(); goCheckout(b.dataset.plan); });
  root.querySelectorAll("[data-plan-card]").forEach(card => {
    card.onclick = () => goCheckout(card.dataset.planCard);
    card.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goCheckout(card.dataset.planCard); } };
  });
}
function goCheckout(planId) {
  if (hasActiveAccess()) { toast("✅ " + accessLabel() + ". Nada a pagar.");
    location.hash = "#/tv"; return; }
  location.hash = "#/checkout?plano=" + encodeURIComponent(planId); }
const PAY_STATE_LABEL = { pending: "Aguardando pagamento", processing: "Em processamento",
  paid: "Aprovado", rejected: "Recusado", cancelled: "Cancelado", expired: "Expirado",
  refunded: "Estornado", contested: "Contestado" };
let payPoll = null;
function setPayStatus(msg, kind = "") {
  const el = $("#pay-status"); if (!el) return;
  el.hidden = false; el.className = "pay-status " + kind; el.innerHTML = msg;
}
/* v223 (9 regras): etapas visiveis + espera com prazo honesto. */
let payWaitTimer = null;
function paySteps(active) {
  const steps = ["Gerando o pagamento", "Aguardando a confirmação", "Liberando seu acesso"];
  return '<ol class="mf-steps">' + steps.map((t, i) =>
    `<li class="${i < active ? "done" : i === active ? "now" : ""}">${i < active ? "✓" : i + 1} ${t}</li>`).join("") + "</ol>";
}
function payWait(active, label, estimateSec) {
  clearInterval(payWaitTimer);
  const started = Date.now();
  const draw = () => {
    const elapsed = Math.floor((Date.now() - started) / 1000);
    const left = estimateSec - elapsed;
    const when = left > 0 ? `Faltam ~${left} segundo${left === 1 ? "" : "s"}`
      : "Está demorando mais que o normal, mas continua tentando — não feche esta tela";
    setPayStatus(`<b>${label}</b><br><span class="mf-wait">${when} · ${elapsed}s decorridos</span>` + paySteps(active), "wait");
  };
  draw(); payWaitTimer = setInterval(draw, 1000);
}
function payWaitStop() { clearInterval(payWaitTimer); payWaitTimer = null; }
async function pollPayment(orderId) {
  clearInterval(payPoll);
  const tick = async () => {
    try {
      const r = await fn("status-pagamento", { order_id: orderId });
      if (r.state === "paid") {
        clearInterval(payPoll); payWaitStop(); localStorage.removeItem("maxflix_pending_order");
        setPayStatus("<b>Pagamento aprovado!</b> Sua assinatura foi liberada. Redirecionando…" + paySteps(3), "ok");
        await loadMe(); setTimeout(() => { location.hash = "#/cliente"; }, 1200);
      } else if (["rejected","cancelled","expired","refunded","contested"].includes(r.state)) {
        clearInterval(payPoll); payWaitStop(); localStorage.removeItem("maxflix_pending_order");
        setPayStatus(`<b>${PAY_STATE_LABEL[r.state] || r.state}.</b> Nenhum acesso foi liberado. Você pode tentar de novo.`, "bad");
      } else if (!payWaitTimer) payWait(1, (PAY_STATE_LABEL[r.state] || "Aguardando pagamento") +
        " — assim que o Mercado Pago confirmar, o acesso libera sozinho aqui. Conferimos a cada 4 segundos.", 60);
    } catch { /* tenta no próximo ciclo */ }
  };
  tick(); payPoll = setInterval(tick, 4000);
}
async function checkout(planId, method = "pix", card = {}) {
  if (!user) { openAccount("signup"); toast("Crie sua conta para assinar este plano."); return; }
  const payBtn = $("#pay-btn") || $("#card-pay");
  if (payBtn) { payBtn.disabled = true; payBtn.setAttribute("aria-busy", "true");
    payBtn.dataset.label = payBtn.textContent;
    payBtn.textContent = method === "pix" ? "Gerando seu Pix…" : "Confirmando cartão…"; }
  payWait(0, method === "pix" ? "Gerando seu Pix" : "Abrindo o pagamento seguro do Mercado Pago", 15);
  try {
    const r = await fn("criar-checkout",
      { plan_id: planId, method, ...card, ref_code: localStorage.getItem("maxflix_ref") || "" });
    if (r.order_id) safeSetLocal("maxflix_pending_order", r.order_id);
    if (method === "pix" && r.qr_code) {
      const box = $("#pix-box");
      if (box) { box.hidden = false;
        $("#pix-qr").src = r.qr_code_base64 ? "data:image/png;base64," + r.qr_code_base64 : "";
        $("#pix-code").value = r.qr_code;
        const expEl = $("#pix-expires"), expAt = new Date(r.expires_at).getTime();
        const tickExp = () => { const left = Math.max(0, Math.floor((expAt - Date.now()) / 1000));
          expEl.textContent = left > 0
            ? `Válido até ${new Date(expAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · faltam ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
            : "Este Pix venceu. Gere um novo para pagar."; };
        tickExp(); clearInterval(window.__mfPixExp); window.__mfPixExp = setInterval(tickExp, 1000);
      }
      payWaitStop();
      payWait(1, "Aguardando pagamento — pague o Pix e o acesso libera sozinho, sem mandar comprovante. Conferimos a cada 4 segundos.", 60);
      pollPayment(r.order_id);
    } else if (method === "card" && r.order_id) {
      payWaitStop();
      payWait(1, "Confirmando cartão com o Mercado Pago. Conferimos a cada 4 segundos.", 60);
      pollPayment(r.order_id);
    } else if (r.checkout_url) location.href = r.checkout_url;
    else { payWaitStop(); setPayStatus("Não foi possível abrir o pagamento agora. Tente de novo.", "bad"); }
  } catch (e) {
    payWaitStop();
    const m = String(e.message || "");
    setPayStatus(m.includes("live_not_approved") || m.includes("payments_not_configured")
      ? "<b>Pagamentos em ativação.</b> Estamos validando o Mercado Pago em ambiente de teste; nenhuma cobrança real foi feita."
      : "Não foi possível abrir o pagamento agora. Tente de novo em instantes."
        + (m.includes("mercado_pago_error") ? "<br><small>" + esc(m) + "</small>" : ""), "bad");
  } finally {
    const b = $("#pay-btn") || $("#card-pay");
    const pixShown = $("#pix-box") && !$("#pix-box").hidden;
    if (b && b.dataset.label && !pixShown) {
      b.disabled = false; b.removeAttribute("aria-busy"); b.textContent = b.dataset.label; }
  }
}
async function loadMe() {
  const before = [user?.id, profile?.role, subscription?.status,
    subscription?.expires_at].join("|");
  const { data: { user: u } } = await supa.auth.getUser(); user = u;
  profile = subscription = null;
  if (user) {
    profile = (await supa.from("profiles").select("*").eq("id", user.id).maybeSingle()).data;
    subscription = (await supa.from("subscriptions").select("*").eq("user_id", user.id).maybeSingle()).data;
  }
  // Catalogo buscado antes de saber quem e (anonimo) nasce com
  // accessible=false e ficava preso no cache: admin vitalicio via
  // "Assinar para assistir" no canal (30/12 21:41). Mudou a
  // identidade/papel/assinatura, a grade e refeita com o acesso certo.
  const after = [user?.id, profile?.role, subscription?.status,
    subscription?.expires_at].join("|");
  if (before !== after && (catalog.length || channelCatalog?.length)) {
    catalog = []; channelCatalog = null;
  }
  syncTrialButtons();
}
// Primeira carga do perfil compartilhada: grade espera saber quem e
// antes de normalizar accessible (render inicial roda antes).
let mePromise = null;
const ensureMe = () => mePromise ??= loadMe().catch(() => {});
const activeSub = () => subscription?.status === "active" && new Date(subscription.expires_at) > new Date();
const isAdmin = () => profile?.role === "admin";
// Trava conferida na hora, nao so no accessible gravado na grade:
// admin/assinante ativo nunca ve "Assinar para assistir".
const channelLocked = (i) => !i.accessible && !isAdmin() && !activeSub();
// Assinatura ativa (paga vigente ou Admin/Vitalicia): some todo convite de
// teste gratis (topo/home), no APK, desktop e site. Visitante/sem plano ve.
const memberActive = () => activeSub() || isAdmin();

/* ---------- perfil: bonequinho ou foto (dono 31/12 15:13) ----------
   Guardado neste aparelho, por conta. Foto reduzida pra 256px. */
const AVATARS = ["🦊","🐼","🦁","🐸","🐱","🐶","🤖","👾","🦉","🐯","🦄","🐺"];
const avatarKey = () => "maxflix_avatar_" + (user?.id || "visitante");
function savedAvatar() {
  try { return JSON.parse(localStorage.getItem(avatarKey()) || "null"); }
  catch { return null; }
}
function avatarHTML(size) {
  const a = savedAvatar();
  if (a?.type === "photo" && /^data:image\//.test(a.value || ""))
    return `<img class="avatar-img" src="${a.value}" alt="" width="${size}" height="${size}">`;
  if (a?.type === "emoji" && AVATARS.includes(a.value)) return esc(a.value);
  const name = (profile?.name || user?.email || "").trim();
  return name ? esc(name[0].toUpperCase()) : "👤";
}
function syncTopAccount() {
  const box = document.querySelector("#top-avatar");
  if (box) box.innerHTML = profileAvatarHTML(activeProfile(), 38);
  const acct = document.querySelector(".top-account");
  if (acct && !acct.dataset.pickerBound) { acct.dataset.pickerBound = "1";
    acct.addEventListener("click", (ev) => { ev.preventDefault(); openProfilePicker(); }); }
  const side = document.querySelector(".side-avatar");
  if (side) side.innerHTML = avatarHTML(36);
}
function tickTopClock() {
  const el = document.querySelector("#top-clock");
  if (el) el.textContent = new Date().toLocaleTimeString("pt-BR",
    { hour: "2-digit", minute: "2-digit" });
}
setInterval(tickTopClock, 20000);


/* ---------- perfis por conta + infantil (dono 31/12 15:14) ----------
   "Quem esta assistindo?": perfis separados na mesma conta, com
   perfil infantil. O pai escolhe a idade maxima: L, 6, 10 ou 12.
   No infantil so filme/serie de crianca dentro da idade e canal de
   TV so de desenho. Nada de adulto. Sem classificacao etaria nos
   metadados, o filtro e conservador por genero: sem sinal infantil
   (Infantil/Familia/Animacao) nao entra; genero adulto bloqueia. */
const KIDS_AGES = [0, 6, 10, 12];
const kidsAgeLabel = (a) => a === 0 ? "Livre (L)" : a + " anos";
const profilesKey = () => "maxflix_profiles_" + (user?.id || "visitante");
const activeProfileKey = () => "maxflix_active_profile_" + (user?.id || "visitante");
function loadProfiles() {
  try {
    const list = JSON.parse(localStorage.getItem(profilesKey()) || "null");
    if (Array.isArray(list) && list.length) return list.slice(0, 5);
  } catch {}
  return [{ id: "principal", name: profile?.name || "Principal",
    avatar: savedAvatar(), kids: false, maxAge: 12 }];
}
function saveProfiles(list) {
  safeSetLocal(profilesKey(), JSON.stringify(list.slice(0, 5)));
}
function activeProfile() {
  const list = loadProfiles();
  const id = localStorage.getItem(activeProfileKey());
  return list.find(p => p.id === id) || list[0];
}
const kidsActive = () => !!activeProfile()?.kids;
const kidsMaxAge = () => {
  const a = Number(activeProfile()?.maxAge);
  return KIDS_AGES.includes(a) ? a : 12;
};
function setActiveProfile(id) {
  safeSetLocal(activeProfileKey(), id);
  document.body.classList.toggle("kids-profile", kidsActive());
  syncTopAccount();
}
function profileAvatarHTML(p, size) {
  const a = p?.avatar;
  if (a?.type === "photo" && /^data:image\//.test(a.value || ""))
    return `<img class="avatar-img" src="${a.value}" alt="" width="${size}" height="${size}">`;
  if (a?.type === "emoji" && AVATARS.includes(a.value)) return esc(a.value);
  return esc((p?.name || "?").trim()[0]?.toUpperCase() || "👤");
}
const KIDS_BLOCKED = ["terror","horror","crime","suspense","thriller","guerra","war",
  "faroeste","western","novela","soap","reality","talk","noticias","news",
  "documentario","documentary","misterio","mystery"];
function titleKidsOk(genres) {
  if (!kidsActive()) return true;
  const g = (genres || []).map(x => normTitle(x));
  if (!g.length) return false;
  if (g.some(x => KIDS_BLOCKED.includes(x))) return false;
  const infantil = g.includes("infantil") || g.includes("kids");
  const familia = g.includes("familia") || g.includes("family");
  const animacao = g.includes("animacao") || g.includes("animation") || g.includes("anime");
  const age = kidsMaxAge();
  if (age === 0) return infantil || (animacao && familia);
  if (age === 6) return infantil || familia || animacao;
  // 10 e 12: continua precisando sinal de crianca/familia/animacao;
  // aventura/comedia/fantasia so junto desse sinal.
  return infantil || familia || animacao;
}
const KIDS_CHANNEL_WORDS = ["infantil","kids","desenho","cartoon","crianca",
  "discovery kids","nick jr","nickelodeon","disney junior","cartoonito",
  "boomerang","tooncast","zoo moo","baby tv","cbeebies","gloob",
  "ra tim bum","cartoon network"];
function channelKidsOk(e) {
  if (!kidsActive()) return true;
  if (e.adult || e.demo) return false;
  const text = normTitle(`${e.name || ""} ${e.display_name || ""} ` +
    `${e.category || ""} ${e.group_name || ""}`);
  return KIDS_CHANNEL_WORDS.some(w => text.includes(normTitle(w)));
}
function openProfilePicker() {
  const list = loadProfiles(), cur = activeProfile();
  openModal(`<div class="profile-picker">
    <h2>Quem está assistindo?</h2>
    <div class="profile-grid">
      ${list.map(p => `<button class="profile-card${p.id === cur.id ? " picked" : ""}"
          data-pick-profile="${esc(p.id)}">
        <span class="profile-face">${profileAvatarHTML(p, 84)}</span>
        <b>${esc(p.name)}</b>
        <small>${p.kids ? "🧒 Infantil · até " + kidsAgeLabel(Number(p.maxAge) || 0) : "Perfil normal"}</small>
      </button>`).join("")}
    </div>
    <p class="muted">Criar, editar idade do infantil e apagar perfil fica em
      <a href="#/configuracoes" data-close-picker>Ajustes › Perfis</a>.</p>
  </div>`);
  document.querySelectorAll("[data-pick-profile]").forEach(b => b.onclick = () => {
    setActiveProfile(b.dataset.pickProfile);
    document.querySelector("#modal")?.close();
    const p = activeProfile();
    toast(p.kids ? `Perfil infantil de ${p.name}: só desenho e título de criança até ${kidsAgeLabel(kidsMaxAge())}.`
      : `Perfil ${p.name} ativo.`);
    if (kidsActive() && ["jogos","adulto"].includes(route())) location.hash = "#/tv";
    else render();
  });
  document.querySelector("[data-close-picker]")?.addEventListener("click",
    () => document.querySelector("#modal")?.close());
}
function profilesSettingsHTML() {
  const list = loadProfiles(), cur = activeProfile();
  return `<div class="profile-list">
    ${list.map(p => `<div class="profile-row" data-profile-row="${esc(p.id)}">
      <span class="profile-face small">${profileAvatarHTML(p, 48)}</span>
      <span class="profile-fields">
        <input data-pf-name value="${esc(p.name)}" maxlength="30" aria-label="Nome do perfil">
        <label class="check"><input type="checkbox" data-pf-kids ${p.kids ? "checked" : ""}> Infantil</label>
        <label>Idade máxima
          <select data-pf-age ${p.kids ? "" : "disabled"}>
            ${KIDS_AGES.map(a => `<option value="${a}" ${Number(p.maxAge) === a ? "selected" : ""}>${kidsAgeLabel(a)}</option>`).join("")}
          </select></label>
      </span>
      <span class="profile-row-actions">
        ${p.id === cur.id ? '<b class="ok">Ativo</b>'
          : `<button class="outline" data-pf-use>Usar</button>`}
        ${list.length > 1 ? '<button class="outline" data-pf-del>Apagar</button>' : ""}
      </span>
    </div>`).join("")}
    </div>
    <p class="settings-actions">
      ${list.length < 5 ? '<button class="btn" id="pf-add">+ Novo perfil</button>' : ""}
      <button class="outline" id="pf-picker">Quem está assistindo?</button>
    </p>
    <p class="muted">No perfil infantil só entram filmes e séries de criança
      dentro da idade escolhida e canais de TV só de desenho. Nada de adulto,
      nem Jogos. Os perfis ficam guardados neste aparelho, por conta.</p>`;
}
function mountProfilesSettings() {
  const save = () => {
    const list = loadProfiles();
    document.querySelectorAll("[data-profile-row]").forEach(row => {
      const p = list.find(x => x.id === row.dataset.profileRow);
      if (!p) return;
      p.name = row.querySelector("[data-pf-name]").value.trim() || p.name;
      p.kids = row.querySelector("[data-pf-kids]").checked;
      p.maxAge = Number(row.querySelector("[data-pf-age]").value);
    });
    saveProfiles(list);
    document.body.classList.toggle("kids-profile", kidsActive());
    syncTopAccount();
  };
  document.querySelectorAll("[data-profile-row]").forEach(row => {
    row.querySelector("[data-pf-name]").onchange = save;
    const kids = row.querySelector("[data-pf-kids]");
    kids.onchange = () => { row.querySelector("[data-pf-age]").disabled = !kids.checked;
      save(); toast(kids.checked ? "Perfil infantil ligado." : "Perfil normal."); render(); };
    row.querySelector("[data-pf-age]").onchange = () => { save();
      toast("Idade máxima do infantil: " + kidsAgeLabel(kidsMaxAge()) + "."); };
    const use = row.querySelector("[data-pf-use]");
    if (use) use.onclick = () => { save(); setActiveProfile(row.dataset.profileRow); render(); };
    const del = row.querySelector("[data-pf-del]");
    if (del) del.onclick = () => {
      const list = loadProfiles().filter(x => x.id !== row.dataset.profileRow);
      saveProfiles(list);
      if (!list.some(x => x.id === activeProfile().id)) setActiveProfile(list[0].id);
      toast("Perfil apagado."); render();
    };
  });
  const add = document.querySelector("#pf-add");
  if (add) add.onclick = () => {
    const list = loadProfiles();
    list.push({ id: "p" + Date.now(), name: "Novo perfil",
      avatar: { type: "emoji", value: AVATARS[list.length % AVATARS.length] },
      kids: false, maxAge: 12 });
    saveProfiles(list); render();
  };
  const picker = document.querySelector("#pf-picker");
  if (picker) picker.onclick = openProfilePicker;
}

/* Ajustes organizados como referencia do dono (31/12 15:13): lista
   de opcoes, cada uma abre so o que ja existe/funciona. */
function settingsMenuHTML() {
  const item = (id, ico, title, sub, body) => `
    <div class="set-item">
      <button class="set-row" data-set-toggle="${id}" aria-expanded="false">
        <span class="set-ico" aria-hidden="true">${ico}</span>
        <span class="set-txt"><b>${title}</b><small>${sub}</small></span>
        <span class="set-arrow" aria-hidden="true">›</span></button>
      <div class="set-body" id="set-body-${id}" hidden>${body}</div>
    </div>`;
  const a = savedAvatar();
  return `<div class="settings-layout">
    <div class="settings-intro">
      <div class="settings-avatar-big" id="settings-avatar">${avatarHTML(96)}</div>
      <h3>${esc(profile?.name || user.email)}</h3>
      <p class="muted">${isAdmin() ? "Admin · Vitalícia" : activeSub() ? "Assinatura ativa" : "Sem assinatura ativa"}</p>
      <p class="muted">Escolha um bonequinho ou uma foto para o seu perfil. Fica guardado neste aparelho.</p>
      <div class="avatar-grid" role="group" aria-label="Escolher bonequinho">
        ${AVATARS.map(e => `<button class="avatar-pick${a?.type === "emoji" && a.value === e ? " picked" : ""}" data-avatar-emoji="${e}" aria-label="Usar ${e} como perfil">${e}</button>`).join("")}
      </div>
      <p><label class="outline avatar-upload">📷 Usar uma foto<input type="file" id="avatar-file" accept="image/*" hidden></label>
      ${a ? '<button class="outline" id="avatar-clear">Tirar foto/bonequinho</button>' : ""}</p>
    </div>
    <div class="settings-menu">
    ${item("conta","👤","Conta","Assinatura, pagamento e histórico", `
      <p class="settings-actions"><a class="btn" href="#/planos">${activeSub() ? "Renovar assinatura" : "Assinar agora"}</a>
      <button class="outline" id="btn-reseller">Revendedor</button>
      ${isAdmin() ? '<button class="outline" id="btn-clients">Clientes e revendedores</button>' : ""}
      <button class="outline" id="logout">Sair</button></p>
      <div id="pay-history"></div>`)}
    ${item("suporte","💬","Suporte","Conte um problema ou mande uma sugestão", `
      <p class="settings-actions"><a class="btn" href="https://wa.me/5584998427802?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20MaxFlix%20TV%20e%20preciso%20de%20ajuda." target="_blank" rel="noopener">Falar no WhatsApp</a>
      <a class="outline" href="#/suporte">Perguntar ao Muse</a></p>`)}
    ${item("listas","☰","Listas e conteúdo","Favoritos, canais e o que você assiste", `
      <p class="settings-actions"><a class="outline" href="#/favoritos">★ Favoritos</a>
      ${offlineCapable() ? '<a class="outline" href="#/baixados">⬇ Baixados</a>' : ""}
      <a class="outline" href="#/tv">TV ao vivo</a>
      <a class="outline" href="#/jogos">⚽ Jogos</a></p>
      ${isAdmin() ? '<p class="muted">Listas, addons e canais você gerencia no painel administrativo abaixo.</p>' : ""}`)}
    ${item("reproducao","▶","Reprodução","Continuar de onde parou e próximo episódio", `
      <p class="muted">Filme e episódio voltam de onde você parou, sozinhos. No player tem o botão <b>Próximo episódio</b>. A fonte é sempre em português, 1080p dublado leve quando houver.</p>`)}
    ${item("legendas","💬","Legendas e áudio","Idioma da legenda e da faixa de áudio", `
      <p class="muted">No player, os botões <b>Áudio</b> e <b>Legendas</b> trocam a faixa na hora, com o idioma escrito. Português já vem selecionado quando existe.</p>`)}
    ${item("aparencia","✦","Aparência e acessibilidade","Foto de perfil, foco do controle e hora", `
      <p class="muted">Bonequinho ou foto você escolhe aqui do lado. Na TV, as setas do controle movem um foco bem visível. A hora fica no topo, do lado da engrenagem.</p>`)}
    ${item("perfis","👥","Perfis","Quem está assistindo, com infantil por idade", profilesSettingsHTML())}
    ${item("celular","📱","Controle pelo celular","Assista no celular, TV e computador", `
      <p class="settings-actions"><a class="outline" href="#/download" data-app-download>Baixar aplicativo</a></p>
      <p class="muted">Mesma conta no celular, na TV e no computador. Na TV dá para usar só o controle: setas, OK e voltar.</p>`)}
    ${item("aplicativo","⬇","Aplicativo","Atualização, atalhos e tela cheia", nativePlayer() ? `
      <p class="muted">Versão instalada: <b>${esc(nativePlayer().version?.() || "?")}</b>. Versão nova o aplicativo avisa e atualiza por aqui, mantendo seu login.</p>
      <button class="btn" id="btn-check-update">Verificar atualização</button>` : `
      <p class="settings-actions"><a class="outline" href="#/download" data-app-download>Baixar aplicativo</a></p>
      <p class="muted">No aplicativo, a atualização avisa sozinha dentro dele.</p>`)}
    ${item("parental","🔒","Controle parental","Conteúdo adulto e senha (PIN)", `
      <p class="settings-actions"><a class="outline" href="#/adulto">Área +18 com PIN</a></p>
      <p class="muted">Conteúdo adulto fica separado e só abre com seu PIN de 4 dígitos.</p>`)}
    ${item("conexao","🔗","Verificar conexão","Internet e velocidade deste aparelho", `
      <p><button class="btn" id="btn-check-conn">Testar agora</button>
      <span class="muted" id="conn-status"></span></p>`)}
    </div>
  </div>`;
}
function mountSettingsMenu() {
  mountProfilesSettings();
  document.querySelectorAll("[data-set-toggle]").forEach(btn => {
    btn.onclick = () => {
      const body = document.querySelector("#set-body-" + btn.dataset.setToggle);
      const open = body.hidden;
      document.querySelectorAll(".set-body").forEach(b => b.hidden = true);
      document.querySelectorAll("[data-set-toggle]").forEach(b =>
        b.setAttribute("aria-expanded", "false"));
      body.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    };
  });
  const refreshAvatar = () => { syncTopAccount(); render(); };
  document.querySelectorAll("[data-avatar-emoji]").forEach(b => b.onclick = () => {
    safeSetLocal(avatarKey(), JSON.stringify({ type: "emoji", value: b.dataset.avatarEmoji }));
    const list = loadProfiles(), cur = list.find(x => x.id === activeProfile().id);
    if (cur) { cur.avatar = { type: "emoji", value: b.dataset.avatarEmoji }; saveProfiles(list); }
    toast("Bonequinho salvo no seu perfil."); refreshAvatar(); });
  const clear = document.querySelector("#avatar-clear");
  if (clear) clear.onclick = () => { localStorage.removeItem(avatarKey());
    toast("Perfil voltou ao padrão."); refreshAvatar(); };
  const file = document.querySelector("#avatar-file");
  if (file) file.onchange = () => {
    const f = file.files?.[0]; if (!f) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = c.height = 256;
      const side = Math.min(img.width, img.height);
      c.getContext("2d").drawImage(img, (img.width - side) / 2,
        (img.height - side) / 2, side, side, 0, 0, 256, 256);
      URL.revokeObjectURL(img.src);
      const photo = c.toDataURL("image/jpeg", 0.85);
      if (safeSetLocal(avatarKey(), JSON.stringify({ type: "photo", value: photo }))) {
        const list = loadProfiles(), cur = list.find(x => x.id === activeProfile().id);
        if (cur) { cur.avatar = { type: "photo", value: photo }; saveProfiles(list); }
        toast("Foto salva no seu perfil."); refreshAvatar();
      } else toast("Não coube guardar a foto neste aparelho.");
    };
    img.onerror = () => toast("Não consegui ler essa imagem.");
    img.src = URL.createObjectURL(f);
  };
  const conn = document.querySelector("#btn-check-conn");
  if (conn) conn.onclick = async () => {
    const st = document.querySelector("#conn-status");
    st.textContent = " Testando…";
    const t0 = performance.now();
    try {
      const r = await fetch("versoes.json?conn=" + Date.now(), { cache: "no-store" });
      const ms = Math.round(performance.now() - t0);
      st.textContent = r.ok ? ` Internet ok — respondeu em ${ms} ms.`
        : " Servidor respondeu com erro " + r.status + ".";
    } catch { st.textContent = " Sem internet neste aparelho agora."; }
  };
}

function syncTrialButtons() {
  document.body.classList.toggle("kids-profile", kidsActive());
  syncTopAccount(); tickTopClock();
  document.body.classList.toggle("member-active", memberActive());
  document.querySelectorAll("[data-trial-top]").forEach((b) => {
    b.hidden = memberActive();
  });
  // Rodape limpo pro visitante: painel so admin logado, +18 so assinante.
  document.querySelectorAll("[data-footer-admin]").forEach((b) => {
    b.hidden = !isAdmin();
  });
  document.querySelectorAll("[data-footer-adult]").forEach((b) => {
    b.hidden = !memberActive();
  });
}

/* Canais públicos do teste grátis de 1h (demonstração de 60s
   removida a pedido do dono em 31/12 16:34; fora da guia e da
   tela inicial, só aparecem na página do teste). */
const DEMOS = [
  { id: "demo-cultura", name: "Cultura Fast", cat: "Cultura e educação", hue: 348, label: "C",
    logo: "https://i.ibb.co/HDv0ZPZ1/quadrada-3-pequeno-1723832301.png",
    stream: "https://fpa-gateway.tvcultura.com.br:8181/memfs/606caef0-a290-413d-9f1f-8fcdb3a73831.m3u8" },
  { id: "demo-sbtnews", name: "SBT News", cat: "Notícias ao vivo", hue: 210, label: "S",
    logo: "https://upload.wikimedia.org/wikipedia/commons/4/42/SBT_News_2025.svg",
    stream: "https://dai.google.com/linear/hls/event/1XSOdtQ0SH2G8OEmEfGgjQ/master.m3u8" },
  { id: "demo-tvers", name: "TVE RS", cat: "TV pública · Cultura", hue: 150, label: "T",
    logo: "https://i.imgur.com/MQ6lJpS.png",
    stream: "https://streaming.procergs.com.br:8443/tve/stve/playlist.m3u8" },
];
let DEMO_SECONDS = 60;
let demoChannels = [...DEMOS];
const demoUsed = (id) => localStorage.getItem("maxflix_demo_" + id) === "used" ||
  sessionStorage.getItem("maxflix_demo_" + id) === "used";
const demoUnlimited = () => activeSub() || isAdmin();
async function loadDemoConfig() {
  try {
    const { data } = await supa.from("settings").select("value").eq("key", "demo_config").single();
    const cfgDemo = data?.value ? JSON.parse(data.value) : null;
    if (cfgDemo) applyDemoConfig(cfgDemo);
  } catch {}
  try { const local = JSON.parse(localStorage.getItem("maxflix_demo_config") || "null");
    if (local && !demoChannels._fromServer) applyDemoConfig(local); } catch {}
  if (["inicio","tv","canais"].includes(route())) render();
}
// Canal fechado sem licença nunca entra na demo, mesmo se ficou salvo
// numa configuração antiga (servidor ou navegador): ex. Cartoon/History.
const DEMO_BLOCKED = /cartoon[\s_-]*network|\bcartoon\b|history\s*channel|discovery|globo/i;
function applyDemoConfig(c) {
  if (Number(c.seconds) >= 10 && Number(c.seconds) <= 3600) DEMO_SECONDS = Number(c.seconds);
  // Lista vazia e escolha do dono (31/12 15:45): nenhum canal
  // demonstrativo. Nao ressuscita os padroes por cima da remocao.
  if (Array.isArray(c.channels)) {
    demoChannels = c.channels.filter(x => x && x.name && /^https:\/\//.test(x.stream || "")
      && !DEMO_BLOCKED.test(x.name + " " + (x.stream || "") + " " + (x.logo || "")))
      .map((x,i)=>({ id: x.id || "demo-custom-"+i, name:x.name, cat:x.cat||"Demonstração",
        hue: x.hue ?? 348, label:(x.name||"M")[0], logo:x.logo||"", stream:x.stream }));
  }
}
let demoTimer = null, demoAnim = null;
function stopDemo() { clearInterval(demoTimer); cancelAnimationFrame(demoAnim); demoTimer = demoAnim = null; }
function drawDemoScene(ctx, w, h, demo, t) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `hsl(${demo.hue} 70% 12%)`); g.addColorStop(.55, `hsl(${demo.hue} 85% 30%)`);
  g.addColorStop(1, "#09090B"); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 5; i++) { // faixas diagonais animadas estilo pôster
    const x = ((t * (28 + i * 9) + i * w / 4) % (w * 1.5)) - w * .25;
    ctx.save(); ctx.translate(x, 0); ctx.rotate(.32);
    ctx.fillStyle = `hsla(${(demo.hue + i * 38) % 360} 85% ${34 + i * 6}% / .55)`;
    ctx.fillRect(0, -h * .3, w * .13, h * 1.7); ctx.restore();
  }
  const cx = w / 2, cy = h / 2, r = h * (.26 + Math.sin(t * 1.6) * .02);
  const rg = ctx.createRadialGradient(cx - r * .3, cy - r * .3, r * .1, cx, cy, r);
  rg.addColorStop(0, "#fff"); rg.addColorStop(.35, `hsl(${demo.hue} 90% 62%)`); rg.addColorStop(1, `hsl(${demo.hue} 85% 26%)`);
  ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textAlign = "center";
  ctx.font = `900 ${Math.round(h * .11)}px Outfit, sans-serif`;
  ctx.fillText(demo.label, cx, cy + h * .04);
  ctx.font = `700 ${Math.round(h * .045)}px Inter, sans-serif`; ctx.globalAlpha = .9;
  ctx.fillText("Demonstração MAXFLIX TV", cx, cy + h * .15); ctx.globalAlpha = 1;
}
function convertHTML(note) {
  return `<div class="convert"><div class="lock-big">🔒</div>
    <h2>Seu entretenimento não precisa parar aqui!</h2>
    <p class="muted">${esc(note)} Assine a MAXFLIX TV e desbloqueie todos os canais disponíveis no seu plano.</p>
    <p><strong style="font-size:26px">A partir de R$ 9,99/mês.</strong></p>
    <a class="btn pulse-btn" href="#/planos">QUERO CONTINUAR ASSISTINDO</a>
    <a class="outline" href="#/planos">CONHECER TODOS OS PLANOS</a></div>`;
}

/* ---------- catálogo (só assinante ativo/admin; URL via Edge Function) ---------- */
const CATEGORIES = ["Infantil","Esportes","Documentários","Notícias","Entretenimento","Música","Internacional"];
const CAT_ART = { Infantil:["#f59e0b","#ef233c"], Esportes:["#16a34a","#065f46"],
  "Documentários":["#0ea5e9","#1e3a8a"], "Notícias":["#334155","#0f172a"],
  Entretenimento:["#EF233C","#7f1d2d"], "Música":["#8b5cf6","#4c1d95"],
  Internacional:["#0891b2","#164e63"], Filmes:["#EF233C","#450a0a"], "Séries":["#db2777","#500724"] };

// Card sem capa nunca fica preto (dono 31/12 22:00, busca "rau"):
// placeholder com gradiente + titulo atras da imagem; se a capa
// falhar, tenta a alternativa (background/logo) e por fim revela
// o placeholder bonito.
const POSTER_GRADIENTS = [["#ef233c","#450a0a"],["#db2777","#500724"],
  ["#8b5cf6","#4c1d95"],["#0ea5e9","#1e3a8a"],["#16a34a","#065f46"],
  ["#f59e0b","#7c2d12"],["#0891b2","#164e63"],["#e11d48","#881337"]];
function posterArt(title, ...urls) {
  const t = String(title || "MaxFlix TV");
  let h = 0; for (const c of t) h = (h * 31 + c.codePointAt(0)) >>> 0;
  const [a, b] = POSTER_GRADIENTS[h % POSTER_GRADIENTS.length];
  const list = [...new Set(urls.filter(u => typeof u === "string" && /^https?:\/\//i.test(u)))];
  const img = list.length ? `<img src="${esc(list[0])}"${
    list[1] ? ` data-alt="${esc(list[1])}" data-alts="${esc(encodeURIComponent(JSON.stringify(list.slice(1))))}"` : ""} alt="Capa de ${esc(t)}"
    loading="lazy" decoding="async"
    onerror="window.__maxflixPosterNext&&window.__maxflixPosterNext(this)">` : "";
  return `<div class="poster-art poster-fallback"
    style="background:linear-gradient(155deg,${a},${b})">
    <span>${esc(t)}<small>MAXFLIX TV</small></span>${img}</div>`;
}
function posterCard(title, sub, cat, locked = true, id = "") {
  const [a, b] = CAT_ART[cat] || CAT_ART.Entretenimento;
  return `<button class="poster" title="${esc(title)}" ${id ? `data-cat-id="${esc(id)}"` : `data-locked="1"`}>
    <span class="lock ${locked ? "" : "free-badge"}">${locked ? "🔒 Assinante" : "Grátis"}</span>
    <span class="poster-art" style="background:linear-gradient(155deg,${a},${b})"><span>${esc(title)}</span></span>
    <span class="poster-meta"><b>${esc(title)}</b><small>${esc(sub)}</small></span></button>`;
}
// Colunas da grade publica: import_status/rights_verified_at so tem
// grant p/ authenticated — pedir p/ visitante (anon) derrubava a grade
// direta inteira com 401. RLS ja exclui pendente p/ anon/assinante;
// admin logado pede as colunas extras p/ filtrar pendente na guia.
const GRADE_COLS_PUBLIC = "id,name,group_name,logo_url,enabled,tvg_id,epg_id,category,kind,provider," +
  "availability,last_checked_at,demo_enabled,demo_seconds,access_level,sort_order";
const GRADE_COLS = GRADE_COLS_PUBLIC + ",import_status,rights_verified_at";
const CAT_NORMALIZE = { animation:"Animação", animacao:"Animação", kids:"Infantil",
  children:"Infantil", infantil:"Infantil", sports:"Esportes", esporte:"Esportes",
  esportes:"Esportes", news:"Notícias", noticias:"Notícias", movies:"Filmes",
  movie:"Filmes", filmes:"Filmes", series:"Séries", serie:"Séries",
  documentary:"Documentários", documentarios:"Documentários", music:"Música",
  musica:"Música", entertainment:"Entretenimento", entretenimento:"Entretenimento",
  general:"Entretenimento", geral:"Entretenimento", undefined:"Entretenimento" };

// Imagens/nomes da lista (30/12 20:13): nome de exibicao limpo sem
// apagar o nome original (busca/qualidade continuam usando ele) e
// logo sempre HTTPS (http era bloqueado como mixed content e caia
// na letra). Logo quebrado continua caindo na letra pelo onerror.
function fixMojibake(text) {
  const t = String(text || "");
  if (!/[ÃÂ�]/.test(t)) return t;
  try { return decodeURIComponent(escape(t)); } catch { return t; }
}
function cleanDisplayName(name) {
  const original = fixMojibake(name).trim();
  let t = original.replace(/_/g, " ")
    .replace(/^\s*\[[A-Z]{2,3}\]\s*/i, "")
    .replace(/^\s*[A-Z]{2}\s*[|:]\s*/i, "")
    .replace(/[\[(][^\])]*(?:\b(?:hd|fhd|uhd|4k|sd|720p|1080p|2160p|h265|hevc|backup|alternativo|ao vivo)\b)[^\])]*[\])]/gi, " ")
    .replace(/\b(?:full\s*hd|fhd|uhd|4k|hd|sd|720p|1080p|2160p|h265|hevc|backup|alternativo)\b/gi, " ")
    .replace(/\s*[|·•-]\s*$/g, "")
    .replace(/\s{2,}/g, " ").trim();
  return t || original || "Canal";
}
const cleanLogoUrl = (url) => {
  const u = String(url || "").trim().replace(/^http:\/\//i, "https://");
  // Logo do imgur morto volta como imagem preta "The image you are
  // requesting does not exist" (print 31/12 14:34, Futura) e o
  // onerror nao dispara: sem logo, cai na letra do canal.
  if (/^https:\/\/i\.imgur\.com\//i.test(u)) return "";
  try { return encodeURI(u); } catch { return u; }
};
// Titulo do player (30/12 20:35): a fonte do addon manda nome com
// emoji e varias linhas ("fogo Homem-Aranha / Dublado / Zeus") e isso
// virava nome duplicado na tela e "?" no meio. Player mostra UMA linha
// limpa; dublado/legendado vira informacao, nao parte do nome.
function cleanPlayerTitle(raw, fallback = "MaxFlix TV") {
  const first = String(raw || "").split(/\r?\n/).map(x => x.trim())
    .find(Boolean) || "";
  const t = cleanDisplayName(first.replace(/^[^\p{L}\p{N}]+/u, ""));
  return t && t !== "Canal" ? t : fallback;
}
const streamAudioInfo = (raw) => /dublado|áudio português|audio portugues/i.test(raw || "") ? "Dublado PT-BR"
  : /legendado/i.test(raw || "") ? "Legendado PT-BR" : "";
function normalizeCategory(cat, name, group) {
  const raw = String(cat || "").trim();
  const key = raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (CAT_NORMALIZE[key]) return CAT_NORMALIZE[key];
  if (raw && raw !== "Geral") return raw;
  return autoCategory(name, group || "");
}
function autoCategory(name, group) {
  const t = (group + " " + name).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/infantil|kids|crianca|desenho|cartoon|baby/.test(t)) return "Infantil";
  if (/esporte|sport|futebol|premiere|combate|luta|tenis|nba/.test(t)) return "Esportes";
  if (/document|natureza|historia|ciencia|discovery|animal|national/.test(t)) return "Documentários";
  if (/noticia|news|jornal/.test(t)) return "Notícias";
  if (/musica|music|clipe|sertanejo|rock/.test(t)) return "Música";
  if (/filme|movie|cinema|telecine/.test(t)) return "Filmes";
  if (/serie|series|temporada/.test(t)) return "Séries";
  if (/internacional|international|espanol|latino/.test(t)) return "Internacional";
  return group && group !== "Geral" ? group : "Entretenimento";
}
function inferKind(i) {
  // O kind gravado no banco manda: canal ao vivo de filmes/séries
  // (ex.: Pluto TV Cine/Séries, kind=channel) NÃO vira filme/série
  // só pelo nome/grupo — inferir só quando o banco não informou.
  if (["channel", "movie", "series"].includes(i.kind)) return i.kind;
  const t = ((i.group_name || "") + " " + (i.category || "") + " " + (i.name || ""))
    .toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // Canal de filme (ex.: Telecine/HBO no grupo Filmes) é CANAL, vai para Canais.
  if (/canal|channel|ao vivo|live|telecine|hbo|cinemax|premiere|espn|sportv/.test(t)) return "channel";
  if (/serie|series|temporada|novela/.test(t)) return "series";
  if (/filme|movie|movies|cinema|vod/.test(t)) return "movie";
  return i.kind || "channel";
}
// Canais adultos da lista (Adultos/XXX +18/OnlyFans/Privacy): ficam
// fora da guia/busca/favoritos ate desbloquear com o PIN +18 (mesmo
// PIN da area adulta, sessao validada no servidor). A entrega da URL
// tambem exige a sessao (entregar-material devolve adult_locked).
const ADULT_CHANNEL_RE = /(adultos?|xxx|\+18|onlyfans|privacy|hentai|porn)/i;
function isAdultChannel(i) {
  return !!i && ADULT_CHANNEL_RE.test(
    `${i.category || ""} ${i.group_name || ""} ${i.name || ""}`);
}
/* Adulto/hentai de addon (dono 31/12 15:50): so aparece e toca na
   area +18, depois do PIN. Fora dela (Filmes/Series/Animes, busca,
   plataformas, continuar assistindo, ficha e play) nunca entra, nem
   com a sessao +18 desbloqueada. Sinal forte: flag adult do
   metadado, genero Adult/Hentai/Erotico, nome do titulo/catalogo/
   addon com hentai/porn/xxx/+18/onlyfans. Classificacao 18 sozinha
   NAO bloqueia (filme comum 18 continua normal). */
// Inclui os addons adultos cadastrados pelo nome (Midnight, Porn
// Tube, OnlyPorn, Hanime, JAV): sem "jav/midnight/hanime/onlyporn/
// uncensored" aqui, a fileira "JAV - JAV Uncensored" vazava pra guia
// Filmes fora da area +18 (print dono 31/12 21:35).
const ADULT_META_RE = /(hentai|porn|xxx|onlyfans|pornhub|xvideos|redtube|brazzers|\+18|18\+|adultos?\b|adult\b|erotic|erotico|erótico|\bjav\b|midnight|hanime|onlyporn|uncensored)/i;
const isAdultText = (t) => ADULT_META_RE.test(String(t || ""));
function isAdultMeta(m, context = "") {
  if (!m) return false;
  if (m.adult === true) return true;
  if (isAdultText(context)) return true;
  if ((m.genres || []).some(g => isAdultText(g))) return true;
  return isAdultText(m.name || m.title || "");
}
/* Dentro da area +18, separado (dono 31/12 15:58): hentai/anime de
   um lado, porno normal do outro. Sinal de anime no addon, catalogo,
   genero ou titulo manda pro lado hentai; o resto e porno normal. */
const ADULT_ANIME_RE = /(hentai|anime|animação|animacao|animation|cartoon|desenho)/i;
const adultKindOf = (...parts) =>
  ADULT_ANIME_RE.test(parts.flat().filter(Boolean).join(" ")) ? "hentai" : "porno";
const adultAddonContext = (a, manifest, c) =>
  [a?.name, manifest?.name, manifest?.id, c?.id, c?.name].filter(Boolean).join(" ");
function normalizeChannel(i) {
  return { ...i, adult: isAdultChannel(i),
    display_name: cleanDisplayName(i.name),
    logo_url: cleanLogoUrl(i.logo_url) || null,
    category: normalizeCategory(i.category, i.name, i.group_name || ""),
    kind: inferKind(i), availability: i.availability || "unknown",
    access_level: i.access_level || "subscriber",
    demo_enabled: !!i.demo_enabled, demo_seconds: Number(i.demo_seconds) || DEMO_SECONDS,
    accessible: isAdmin() || activeSub() ? true : (i.accessible ?? false), epg: i.epg || [] };
}
// Paginado 1000/lote: PostgREST corta em 1000 e a grade truncava calada.
async function fetchAllMaterials(select,
  { enabledOnly = false, legacy = false, kind = null, light = false,
    onProgress = null } = {}) {
  const page = (from, withCount = false) => {
    let q = supa.from("materials")
      .select(select, withCount ? { count: "exact" } : undefined);
    if (enabledOnly) q = q.eq("enabled", true);
    if (kind) q = q.eq("kind", kind);
    // light (admin): ordem pela PK. Ordenar por sort_order/category/name
    // obrigava varrer+ordenar os ~21 mil itens a cada pagina, avaliando
    // RLS linha a linha, e com count exact em cima dava
    // "canceling statement due to statement timeout" no Canais premium
    // (30/12 20:30). Quem chama ordena no cliente depois de ler.
    q = light ? q.order("id")
      : legacy ? q.order("group_name").order("name").order("id")
      : q.order("sort_order").order("category").order("name").order("id");
    return q.range(from, from + 999);
  };
  if (light) {
    // Sem count exact (contar tambem varre tudo com RLS) e paginas em
    // SEQUENCIA: medido em 30/12, 4 paginas em paralelo no banco
    // pequeno se atropelavam (13s cada) e voltava o statement timeout;
    // uma por vez cada pagina fica em ~1-2s. Pagina que estourar o
    // prazo tenta 1 vez mais antes de desistir.
    const all = [];
    for (let from = 0; ; from += 1000) {
      let r = await page(from);
      if (r.error) {
        await new Promise((ok) => setTimeout(ok, 800));
        r = await page(from);
      }
      if (r.error) return { data: null, error: r.error };
      all.push(...(r.data || []));
      if (onProgress) onProgress(all.length);
      if ((r.data || []).length < 1000) break;
    }
    return { data: all, error: null };
  }
  const first = await page(0, true);
  if (first.error) return { data: null, error: first.error };
  const all = [...(first.data || [])];
  const total = first.count ?? all.length;
  if (total > all.length) {
    // Paginas restantes em paralelo: sequencial, lista com 21 mil
    // itens (filmes da importacao nova) estourava o prazo e a guia
    // de TV ficava so com a demonstracao ("nenhum canal").
    const starts = [];
    for (let from = 1000; from < total; from += 1000) starts.push(from);
    const rest = await Promise.all(starts.map((from) => page(from)));
    for (const r of rest) {
      if (r.error) return { data: null, error: r.error };
      all.push(...(r.data || []));
    }
  }
  return { data: all, error: null };
}
async function fetchGradeDirect(kind = null) {
  // Grade direto do banco (RLS: só publicado, sem URL). É o caminho
  // rápido quando a função catalogo demora com milhares de canais.
  // kind="channel" (guia de TV) nao arrasta os 17 mil filmes da lista.
  {
    let { data, error } = await withTimeout(
      fetchAllMaterials(user ? GRADE_COLS : GRADE_COLS_PUBLIC,
        { enabledOnly: true, kind }), 20000, "grade_timeout");
    if (error) ({ data, error } = await withTimeout(
      // Fallback com o mesmo kind: sem filtro ele varria os ~21 mil
      // itens (filmes junto) e estourava o timeout do banco.
      fetchAllMaterials("id,name,group_name,logo_url,enabled,category,kind",
        { enabledOnly: true, kind, light: true }),
      20000, "grade_timeout"));
    if (error) throw error;
    const items = (data || []).map(normalizeChannel);
    // EPG agora/a seguir (leitura pública, sem URL de transmissão)
    if (kind && kind !== "channel") return isAdmin() ? items
      : items.filter((i) => ["subscriber", "free"].includes(i.access_level));
    try {
      const { data: epg } = await supa.from("epg_programs")
        .select("material_id,epg_id,title,starts_at,ends_at")
        .gte("ends_at", new Date().toISOString()).order("starts_at").limit(4000);
      const by = new Map();
      (epg || []).forEach(p => { [p.material_id, p.epg_id, normEpgKey(p.epg_id)].forEach(k => {
        if (!k) return; if (!by.has(k)) by.set(k, []);
        if (by.get(k).length < 2) by.get(k).push(p); }); });
      items.forEach(i => i.epg = by.get(i.id) || by.get(i.epg_id)
        || by.get(normEpgKey(i.tvg_id)) || by.get(normEpgKey(i.name)) || []);
    } catch { /* EPG é opcional */ }
    // Direto p/ não-admin: só subscriber/free na grade (canal só-admin
    // não aparece p/ assinante; a liberação real segue no servidor).
    return isAdmin() ? items
      : items.filter((i) => ["subscriber", "free"].includes(i.access_level));
  }
}
// EPG agora/a seguir (31/12 14:20): a URL antiga do globetvapp
// morreu (404) e epg_programs ficou vazia. Fonte viva: BrazilTVEPG
// (Claro/Vivoplay/Globo, atualizada varias vezes ao dia). A funcao
// "epg" busca e importa no servidor; enquanto ela nao sobe, o
// snapshot assets/epg.json (gerado da mesma fonte) segura a guia.
// Sem dado pro canal, nada e inventado: linha fica sem programa.
const EPG_ALIASES = { h2: "history 2", "hbo 2": "hbo2",
  "tv cultura": "cultura", "a e latin america": "a e" };
const epgKeyOf = (v) => { const k = normEpgKey(v); return EPG_ALIASES[k] || k; };
let epgGuidePromise = null;
function loadEpgGuide() {
  if (!epgGuidePromise) epgGuidePromise = (async () => {
    try {
      const r = await withTimeout(fn("epg", {}), 12000, "epg_timeout");
      if (r?.channels && Object.keys(r.channels).length) return r.channels;
    } catch { /* funcao ainda nao publicada: snapshot abaixo */ }
    const r = await fetch("assets/epg.json", { cache: "no-cache" });
    if (!r.ok) throw new Error("epg_snapshot_" + r.status);
    return (await r.json()).channels || {};
  })().catch(() => ({}));
  return epgGuidePromise;
}
async function attachEpg(items) {
  const chans = (items || []).filter((i) => i.kind === "channel");
  if (!chans.length) return items;
  const guide = await withTimeout(loadEpgGuide(), 8000, "epg_timeout")
    .catch(() => ({}));
  if (!guide || !Object.keys(guide).length) return items;
  for (const i of chans) {
    if (i.epg?.length) continue;
    const rows = [i.epg_id, i.tvg_id, i.display_name, i.name]
      .map(epgKeyOf).map((k) => guide[k]).find((r) => r?.length);
    if (rows) i.epg = rows.map(([title, startMin, endMin]) => ({
      title, starts_at: new Date(startMin * 60000).toISOString(),
      ends_at: new Date(endMin * 60000).toISOString() }));
  }
  return items;
}
const epgNowNext = (i) => {
  const now = Date.now(), list = i?.epg || [];
  const cur = list.find((p) => Date.parse(p.starts_at) <= now
    && now < Date.parse(p.ends_at));
  const next = list.find((p) => Date.parse(p.starts_at) > now);
  return [cur || null, next || null];
};
async function fetchGrade(kind = null) {
  // Os DOIS caminhos em paralelo: função catalogo (accessible/EPG do
  // servidor) e grade direta (RLS). O primeiro que responder COM
  // canais vence. Antes era sequencial com timeout de 7s: com a lista
  // grande importando, a função estourava o prazo, o fallback demorava
  // outro tanto e a guia ficava só com os 2 de demonstração ("kd os
  // meus canais") como se a lista tivesse sumido.
  const viaFn = withTimeout(fn("catalogo", kind ? { kind } : {}), 20000, "catalogo_timeout")
    .then((r) => (r.items || []).map(normalizeChannel));
  const viaDirect = fetchGradeDirect(kind);
  // Corrida: resolve no primeiro caminho que trouxer canais; caminho
  // vazio/erro não vence. Só desiste quando os dois falharem/vierem
  // vazios (aí devolve [] e quem chamou tenta de novo uma vez).
  return new Promise((resolve) => {
    let pending = 2, done = false;
    const fail = () => { if (!done && --pending === 0) resolve([]); };
    for (const p of [viaFn, viaDirect]) p.then(async (items) => {
      if (items.length && !done) { done = true;
        resolve(kind === "movie" || kind === "series" ? items
          : await attachEpg(items)); }
      else fail();
    }, fail);
  });
}
function channelDedupeKey(i) {
  const id = String(i.tvg_id || i.epg_id || "").toLowerCase().trim();
  if (id) return "id|" + id;
  const name = String(i.name || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(hd|fhd|full hd|4k|uhd|sd|720p|1080p|2160p|h265|hevc|backup|alternativo|alt)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim();
  return "name|" + name;
}
function channelQuality(i) {
  let q = 0;
  if (i.availability === "online") q += 100;
  if (i.availability === "offline") q -= 100;
  if (i.logo_url) q += 20;
  if (i.tvg_id || i.epg_id) q += 10;
  if (/4k|uhd|2160/i.test(i.name || "")) q += 2;
  else if (/fhd|1080/i.test(i.name || "")) q += 6;
  else if (/\bhd\b|720/i.test(i.name || "")) q += 4;
  if (i.demo_enabled) q += 2;
  if (i.accessible) q += 30;
  // Liso > pesado: 4K/H265 trava ou nem toca em muito Chrome/TV;
  // fonte FHD/HD do mesmo canal entra antes na troca automática.
  if (/h265|hevc/i.test(i.name || "")) q -= 15;
  return q;
}
function dedupeChannels(list) {
  // Mesmo canal vindo de várias listas = UM canal na guia, com todas
  // as fontes vinculadas (sources, melhor primeiro). Se uma fonte não
  // pegar, o player troca sozinho para a próxima (playSources).
  const groups = new Map();
  for (const i of list || []) {
    const k = channelDedupeKey(i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  return [...groups.values()].map((g) => {
    const sources = [...g].sort((a, b) => channelQuality(b) - channelQuality(a));
    const best = sources[0];
    return { ...best,
      logo_url: best.logo_url || sources.find((x) => x.logo_url)?.logo_url || null,
      epg: (best.epg && best.epg.length) ? best.epg
        : sources.find((x) => x.epg && x.epg.length)?.epg || [],
      adult: sources.some((x) => x.adult),
      accessible: sources.some((x) => x.accessible),
      demo_enabled: sources.some((x) => x.demo_enabled),
      availability: sources.some((x) => x.availability === "online") ? "online"
        : best.availability,
      sources, source_count: sources.length };
  });
}
// Fontes na ordem de tentativa: a última que funcionou neste aparelho
// entra primeiro; depois as demais pela qualidade. Offline/locked só
// entram se não houver nenhuma fonte melhor.
function orderedSources(item) {
  let sources = (item?.sources && item.sources.length) ? [...item.sources] : [item];
  const usable = sources.filter((x) => x && x.availability !== "offline" && x.accessible !== false);
  if (usable.length) sources = usable;
  try {
    const pref = JSON.parse(localStorage.getItem("maxflix_source_pref") || "{}");
    const id = pref[channelDedupeKey(item)];
    if (id) sources.sort((a, b) =>
      (String(b.id) === String(id)) - (String(a.id) === String(id)));
  } catch { /* sem preferência salva */ }
  return sources;
}
function saveSourcePref(item, sourceId) {
  try {
    const pref = JSON.parse(localStorage.getItem("maxflix_source_pref") || "{}");
    pref[channelDedupeKey(item)] = sourceId;
    safeSetLocal("maxflix_source_pref", JSON.stringify(pref));
  } catch { /* preferência é só otimização */ }
}
// Canal fora do ar responde com a tela "Stream Not on Air" e
// atrapalha a lista com opção que não roda (ordens dele 31/12/2026
// 14:24 PPV e 14:34 TODOS os canais, ex. Futura). Offline provado
// sai da grade do cliente (buildGrade); PPV só aparece com
// disponibilidade ONLINE provada pela checagem periódica
// (verificar-canais); unknown/offline fica fora, sem apagar o
// cadastro — quando a fonte voltar, a checagem marca online e o
// canal volta sozinho na próxima abertura da grade.
const isPpvEventChannel = (i) => i.kind === "channel" &&
  /\bppv\b/i.test(`${i.group_name || ""} ${i.name || ""}`);
const ppvVisible = (i) => !isPpvEventChannel(i) || i.availability === "online";
const buildGrade = (items) => dedupeChannels(items.filter(i =>
  i.availability !== "offline" && ppvVisible(i) &&
  !(i.import_status === "pending_authorization" && !i.rights_verified_at) &&
  i.enabled !== false));
let channelCatalog = null, channelCatalogPromise = null;
// Limpeza "Stream Not on Air" (14:34/14:49): a maioria dos canais nunca
// foi checada (unknown) e a tela de fora do ar só aparece tocando. A
// varredura pública limitada da verificar-canais checa TODOS em lotes
// sem depender de admin; quem cair offline/slate sai da grade na hora
// (cadastro intacto) e volta sozinho quando marcar online de novo.
let autoVerifyRunning = false;
async function autoVerifyChannels() {
  // Varredura de TODOS os canais (ordem 31/12 14:49 "pesquisa todos"):
  // não depende mais do dono abrir como admin. Qualquer aparelho dispara
  // lotes public_sweep; o servidor escolhe os nunca checados/vencidos
  // (>6h), marca online/offline e quem mostrar "Stream Not on Air" sai
  // da grade na hora. No máximo uma varredura por hora por aparelho.
  if (autoVerifyRunning || !channelCatalog?.length) return;
  try {
    const last = Number(localStorage.getItem("maxflix_auto_verify_at") || 0);
    if (Date.now() - last < 3600e3) return;
  } catch { /* sem storage: roda mesmo assim uma vez */ }
  autoVerifyRunning = true;
  let removed = 0, started = false;
  try {
    for (let batchNo = 0; batchNo < 40; batchNo++) {
      let r;
      try { r = await fn("verificar-canais", { public_sweep: true, limit: 200 }); }
      catch { break; }
      if (!started) { started = true;
        safeSetLocal("maxflix_auto_verify_at", String(Date.now())); }
      const byId = new Map((r.results || []).map((x) => [String(x.id), x.status]));
      if (!byId.size) break;
      const apply = (list) => (list || []).map((ch) => {
        const srcs = (ch.sources && ch.sources.length) ? ch.sources : [ch];
        let touched = false;
        const next = srcs.map((src) => byId.has(String(src.id))
          ? (touched = true, { ...src, availability: byId.get(String(src.id)),
              last_checked_at: new Date().toISOString() }) : src);
        return touched ? { ...ch, sources: next,
          availability: next.some((x) => x.availability === "online") ? "online"
            : next[0].availability } : ch;
      });
      const before = channelCatalog.length;
      channelCatalog = buildGrade(apply(channelCatalog));
      removed += Math.max(0, before - channelCatalog.length);
      if (catalog.length) catalog = [
        ...catalog.filter((x) => x.kind !== "channel"), ...channelCatalog];
      const playing = [...document.querySelectorAll("video")]
        .some((v) => !v.paused && v.currentSrc);
      if (!playing && ["tv", "canais", "area-cliente", "favoritos"].includes(route()))
        render();
      if ((r.checked || 0) < 200) break;
    }
    if (removed) toast(`🧹 ${removed} canal(is) fora do ar saíram da lista.`);
  } finally { autoVerifyRunning = false; }
}
async function ensureChannels() {
  // Guia de TV pede SO canais: a lista nova tem 21.618 itens
  // (17.962 filmes, 12 MB na funcao catalogo) e esperar tudo
  // estourava os prazos dos dois caminhos — sobrava so a demo.
  await ensureMe();
  if (channelCatalog?.length) { autoVerifyChannels(); return channelCatalog; }
  if (catalog.length) {
    channelCatalog = catalog.filter((i) => i.kind === "channel");
    if (channelCatalog.length) { autoVerifyChannels(); return channelCatalog; }
  }
  if (!channelCatalogPromise) channelCatalogPromise = (async () => {
    // Filtro kind tambem aqui: funcao catalogo antiga (antes do
    // redeploy) ignora o kind e devolve filmes junto.
    const onlyChannels = (list) =>
      buildGrade(list.filter((i) => i.kind === "channel"));
    let items = onlyChannels(await fetchGrade("channel"));
    if (!items.length) {
      await new Promise((r) => setTimeout(r, 1800));
      items = onlyChannels(await fetchGrade("channel"));
    }
    channelCatalog = items;
    autoVerifyChannels();
    return items;
  })().finally(() => { channelCatalogPromise = null; });
  return channelCatalogPromise;
}
async function ensureCatalog() {
  await ensureMe();
  if (catalog.length) return catalog;
  // Limpeza da grade (ordem dele 30/12): duplicado/repetido sai ficando só
  // o de melhor qualidade (online > logo > HD/4K) e canal offline sai da
  // grade do cliente. Registro continua no banco/painel admin p/ reverificar
  // e voltar sozinho quando ficar online — nada é apagado.
  // Filtrar ANTES de agrupar: se a melhor ocorrência estiver pendente/
  // offline mas outra lista tiver o mesmo canal publicado e online, o
  // canal aparece com a fonte boa (e as reservas boas vinculadas).
  catalog = buildGrade(await fetchGrade());
  if (!catalog.length) {
    // Grade vazia pode ser só o instante da importação/redeploy:
    // espera um pouco e tenta mais uma vez antes de mostrar só demo.
    await new Promise((r) => setTimeout(r, 1800));
    catalog = buildGrade(await fetchGrade());
  }
  return catalog;
}
function parseM3U(content) {
  return parseM3UReport(content, true).items.filter(i => i.status === "imported");
}
function parseM3ULegacy(content) {
  const items = [], seen = new Set(); let pending = null;
  const attr = (line, n) => (line.match(new RegExp(n + '="([^"]*)"')) || [])[1] || "";
  for (const raw of String(content).split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const name = attr(line, "tvg-name") ||
        (line.includes(",") ? line.slice(line.lastIndexOf(",") + 1).trim() : "Canal");
      const group = attr(line, "group-title") || "Geral";
      pending = { name: name || "Canal", group_name: group,
        logo_url: attr(line, "tvg-logo") || null,
        tvg_id: attr(line, "tvg-id") || null };
      pending.epg_id = pending.tvg_id;
      pending.category = autoCategory(pending.name, group);
      pending.kind = /serie|temporada/i.test(group + name) ? "series"
        : /filme|movie|movies|cinema|vod/i.test(group + name) ? "movie" : "channel";
    } else if (!line.startsWith("#") && pending) {
      if (/^https:\/\//.test(line) && !seen.has(line)) {
        seen.add(line); items.push({ ...pending, url: line, enabled: true }); }
      pending = null;
    }
  }
  return items.slice(0, 10000);
}

const IMPORT_STATUS = { imported: "Adicionado", updated: "Atualizado", duplicate: "Duplicado",
  incompatible: "Incompatível", unavailable: "Indisponível",
  pending_authorization: "Pendente de autorização" };
function parseM3UReport(content, rightsConfirmed, existingUrls = new Set()) {
  const items = [], seen = new Set(existingUrls); let pending = null;
  const attr = (line, n) => (line.match(new RegExp(n + '="([^"]*)"')) || [])[1] || "";
  const classify = (raw) => {
    const url = String(raw.url || "").trim();
    const base = { name: raw.name || "Sem nome", group_name: raw.group_name || "Geral",
      logo_url: raw.logo_url || null, tvg_id: raw.tvg_id || null,
      epg_id: raw.tvg_id || null, url,
      category: autoCategory(raw.name || "", raw.group_name || ""),
      kind: /serie|temporada/i.test((raw.group_name || "") + raw.name) ? "series"
        : /filme|movie|movies|cinema|vod/i.test((raw.group_name || "") + raw.name) ? "movie" : "channel",
      enabled: true };
    if (!url) return { ...base, status: "incompatible",
      reason: "Sem URL de transmissão no item da lista." };
    let u; try { u = new URL(url); } catch {
      return { ...base, status: "incompatible", reason: "URL inválida: " + url.slice(0, 80) }; }
    if (u.username || u.password) return { ...base, status: "incompatible",
      reason: "URL com usuário/senha embutidos não é aceita; peça ao fornecedor uma URL limpa ou token seguro." };
    if (u.protocol !== "https:" && u.protocol !== "http:")
      return { ...base, status: "incompatible",
        reason: "Protocolo incompatível (" + u.protocol + "); só HTTP/HTTPS." };
    // Mesmo canal com URL diferente NÃO é duplicado: vira fonte reserva
    // vinculada ao canal único (troca automática se uma fonte cair).
    // Duplicado é só a mesma URL repetida.
    if (seen.has(u.href)) return { ...base, url: u.href, status: "duplicate",
      reason: "URL duplicada (mesma transmissão já na lista/grade)." };
    seen.add(u.href);
    if (!rightsConfirmed) return { ...base, url: u.href, status: "pending_authorization",
      reason: "Pendente de autorização: cadastrado tecnicamente, invisível ao cliente até aprovar a licença do fornecedor." };
    return { ...base, url: u.href, status: "imported",
      reason: "Importado: HTTPS válido e autorização confirmada pelo admin." };
  };
  for (const rawLine of String(content).split(/\r?\n/)) {
    const line = rawLine.trim(); if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      if (pending) items.push(classify({ ...pending, url: "" }));
      const name = attr(line, "tvg-name") ||
        (line.includes(",") ? line.slice(line.lastIndexOf(",") + 1).trim() : "Canal");
      pending = { name: name || "Canal", group_name: attr(line, "group-title") || "Geral",
        logo_url: attr(line, "tvg-logo") || null, tvg_id: attr(line, "tvg-id") || null };
    } else if (!line.startsWith("#")) {
      items.push(classify({ ...(pending || {}), url: line })); pending = null;
      if (items.length >= 10000) break;
    }
  }
  if (pending && items.length < 10000) items.push(classify({ ...pending, url: "" }));
  const count = (st) => items.filter(i => i.status === st).length;
  const summary = { found: items.length, imported: count("imported"),
    duplicates: count("duplicate"), incompatible: count("incompatible"),
    unavailable: count("unavailable"), pending_authorization: count("pending_authorization") };
  // Pendente de autorização é cadastrado (invisível ao cliente), não é
  // ignorado: ignorado/excluded é só duplicado + incompatível + indisponível.
  summary.ignored = summary.found - summary.imported
    - summary.pending_authorization;
  summary.excluded = summary.ignored;
  return { items, summary };
}
// Relatório gerado antes da correção HTTP/proxy marcava canal HTTP como
// incompatível/ignorado (mixed content). Isso é histórico: HTTP hoje entra
// via proxy HTTPS e, sem licença confirmada, cadastra pendente invisível.
// O relatório antigo não muda sozinho — reimportar a lista gera um novo.
function outdatedHttpReport(items) {
  return (items || []).filter(i => i.status === "incompatible" &&
    /URL HTTP insegura|mixed content/i.test(i.reason || "")).length;
}
function outdatedHttpBanner(items) {
  const n = outdatedHttpReport(items);
  return n ? `<p class="pay-status wait"><b>Relatório antigo:</b> ${n} canal(is)
    foram ignorados pela regra velha de HTTP (mixed content). HTTP não é mais
    ignorado — toca via proxy HTTPS e, sem licença confirmada, entra
    cadastrado como pendente de autorização, invisível ao cliente.
    Reimporte a mesma lista (uma por vez) para gerar o relatório novo.</p>` : "";
}
function importReportHTML(r) {
  if (!r) return "";
  const items = r.items || [];
  return `<div class="panel import-report" style="margin-top:18px">
    <h4>Relatório de importação — transparência total</h4>
    ${outdatedHttpBanner(items)}
    <div class="dash" style="margin:12px 0">
      <div class="stat"><small>Encontrados</small><b>${r.found}</b></div>
      <div class="stat"><small>Adicionados</small><b class="ok">${r.added ?? r.imported}</b></div>
      <div class="stat"><small>Atualizados</small><b>${r.updated || 0}</b></div>
      <div class="stat"><small>Ignorados</small><b class="bad">${r.ignored ?? r.excluded}</b></div>
      <div class="stat"><small>Duplicados</small><b>${r.duplicates || 0}</b></div>
      <div class="stat"><small>Incompatíveis</small><b>${r.incompatible || 0}</b></div>
      <div class="stat"><small>Indisponíveis</small><b>${r.unavailable || 0}</b></div>
      <div class="stat"><small>Pendentes autorização</small><b>${r.pending_authorization || 0}</b></div>
    </div>
    <p class="muted">${r.found} encontrados · ${r.added ?? r.imported} publicados · ${r.updated || 0} atualizados (já existiam, sem duplicar) · ${r.pending_authorization || 0} cadastrados pendentes de autorização (invisíveis ao cliente até aprovar a licença do fornecedor) · ${r.ignored ?? r.excluded} ignorados com motivo individual abaixo.</p>
    <div class="searchbar"><input id="import-report-search" placeholder="Buscar no relatório...">
      <select id="import-report-filter" style="width:auto">
        <option value="">Todos os status</option>
        ${Object.entries(IMPORT_STATUS).map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}
      </select></div>
    <div id="import-report-list" class="import-list"></div></div>`;
}
function mountImportReport(r) {
  const listEl = $("#import-report-list"); if (!listEl || !r) return;
  const draw = () => {
    const q = ($("#import-report-search")?.value || "").toLowerCase();
    const f = $("#import-report-filter")?.value || "";
    const list = (r.items || []).filter(i =>
      (!f || i.status === f) &&
      (i._search ??= (i.name + " " + i.category + " " + i.reason).toLowerCase())
        .includes(q)).slice(0, 200);
    listEl.innerHTML = list.map(i => `<article class="import-item">
      <div class="channel-logo small-logo">${i.logo_url
        ? `<img src="${esc(i.logo_url)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
        : `<span>${esc((i.name || "C")[0])}</span>`}</div>
      <div><b>${esc(i.name)}</b> <span class="status-tag st-${esc(i.status)}">${esc(IMPORT_STATUS[i.status] || i.status)}</span>
      <br><small class="muted">${esc(i.category)}</small>
      <br><small>${esc(i.reason)}</small></div></article>`).join("")
      || "<p class='muted'>Nada neste filtro.</p>";
  };
  const search = $("#import-report-search"), filter = $("#import-report-filter");
  if (search) search.oninput = debounce(draw);
  if (filter) filter.onchange = draw;
  draw();
}
// Entrega em cache curto + dedupe: clicar no canal não espera a Edge
// Function de novo se a guia já pré-buscou ao passar o mouse/focar.
const deliveryCache = new Map();
function deliverMaterial(id) {
  const key = String(id), hit = deliveryCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = (async () => {
    try { return await fn("entregar-material", { material_id: id,
        ...(adultToken ? { adult_session_token: adultToken } : {}) }); }
    catch (e) {
      // Canal adulto sem PIN: nem admin contorna pela rota reserva.
      if (/adult_locked/.test(e.message || "")) throw e;
      if (!isAdmin()) throw e;
      const { data } = await supa.rpc("admin_material_url", { p_id: id });
      if (!data) throw e;
      return { url: data, type: detectStreamFormat(data) };
    }
  })();
  deliveryCache.set(key, { promise, exp: Date.now() + 180000 });
  // Teto de memoria: passar o mouse em centenas de canais nao pode
  // acumular promessa/URL pra sempre (OOM 31/12 14:26). Vencidos e
  // os mais antigos saem; sobram no maximo 60 entregas recentes.
  const now = Date.now();
  for (const [k, v] of deliveryCache)
    if (v.exp <= now) deliveryCache.delete(k);
  while (deliveryCache.size > 60)
    deliveryCache.delete(deliveryCache.keys().next().value);
  promise.catch(() => deliveryCache.delete(key));
  return promise;
}
let prefetchTimer = null;
function prefetchChannel(item) {
  if (!item || item.demo || item.accessible === false) return;
  if ((item.adult || item.raw?.adult) && !adultToken) return;
  clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => {
    orderedSources(item.raw || item).slice(0, 2).forEach((src) => {
      if (src?.id) deliverMaterial(src.id).catch(() => {}); });
  }, 180);
}
/* Barra para selecionar a parte que quer assistir (foto 30/12 17:37: no
   player de filme/serie a barra nativa some na tela cheia e nao da para
   avancar/voltar). Barra propria sempre visivel acima dos controles
   nativos: clicar/arrastar pula para o ponto, botoes -10s/+10s, tempo
   atual/total. So aparece com duracao finita (filme/serie); ao vivo
   (duration Infinity) fica escondida. */
function fmtSeekTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const t = Math.floor(sec), h = Math.floor(t / 3600),
    m = Math.floor((t % 3600) / 60), ss = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
function mountSeekBar(video) {
  if (!video || video.dataset.seekMounted) return;
  const wrap = video.closest(".player-wrap") || video.parentElement;
  if (!wrap) return;
  video.dataset.seekMounted = "1";
  /* Tela cheia tem que ser do conteiner, nunca so do video: o botao
     nativo de fullscreen (e o duplo clique) poe SO o video em tela cheia
     e a barra, que e irma dele, fica fora -- foto 30/12 17:44 "ainda sem
     barra na tela cheia". Tira o fullscreen nativo (fica o botao
     "Tela cheia/Diminuir tela" do conteiner) e, se mesmo assim o video
     entrar sozinho, troca na hora para o conteiner com a barra. */
  try { video.setAttribute("controlsList", "nodownload nofullscreen"); } catch {}
  const fsTarget = () => video.closest(".stream-player-box") || wrap;
  video.addEventListener("dblclick", (e) => {
    e.preventDefault();
    if (document.fullscreenElement) document.exitFullscreen?.();
    else fsTarget().requestFullscreen?.().catch(() => {});
  });
  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement === video)
      fsTarget().requestFullscreen?.().catch(() => {});
    sync();
  });
  const bar = document.createElement("div");
  bar.className = "seekbar"; bar.hidden = true;
  bar.innerHTML = `<button type="button" data-seek-play aria-label="Assistir ou pausar">⏸</button>
    <button type="button" data-seek-back aria-label="Voltar 10 segundos">⏪ 10</button>
    <span class="seek-time">0:00</span>
    <input type="range" data-seek-range min="0" max="1000" step="1" value="0"
      aria-label="Selecionar a parte que quer assistir">
    <span class="seek-dur">0:00</span>
    <button type="button" data-seek-fwd aria-label="Avancar 10 segundos">10 ⏩</button>
    <button type="button" data-volume-mute aria-label="Silenciar ou ligar o som">🔊</button>
    <input type="range" data-volume-range min="0" max="100" step="1" value="100"
      aria-label="Volume">`;
  wrap.appendChild(bar);
  const range = bar.querySelector("[data-seek-range]");
  const cur = bar.querySelector(".seek-time");
  const dur = bar.querySelector(".seek-dur");
  let scrubbing = false;
  const isVod = () => Number.isFinite(video.duration) && video.duration > 0;
  const sync = () => {
    if (!isVod()) { bar.hidden = true; return; }
    bar.hidden = false;
    dur.textContent = fmtSeekTime(video.duration);
    if (!scrubbing) {
      range.value = String(Math.round(
        (video.currentTime / video.duration) * 1000));
      cur.textContent = fmtSeekTime(video.currentTime);
    }
    range.style.setProperty("--seek-pct",
      (Number(range.value) / 10) + "%");
  };
  const seekTo = (sec) => {
    if (!isVod()) return;
    video.currentTime = Math.min(video.duration,
      Math.max(0, sec));
    sync();
  };
  range.addEventListener("pointerdown", () => { scrubbing = true; });
  range.addEventListener("input", () => {
    scrubbing = true;
    if (!isVod()) return;
    const target = (Number(range.value) / 1000) * video.duration;
    cur.textContent = fmtSeekTime(target);
    range.style.setProperty("--seek-pct",
      (Number(range.value) / 10) + "%");
    video.currentTime = target;
  });
  range.addEventListener("change", () => { scrubbing = false; sync(); });
  range.addEventListener("pointerup", () => { scrubbing = false; sync(); });
  const playBtn = bar.querySelector("[data-seek-play]");
  const syncPlay = () => { playBtn.textContent = video.paused ? "▶" : "⏸"; };
  playBtn.onclick = () => { if (video.paused) video.play().catch(() => {});
    else video.pause(); };
  ["play", "playing", "pause", "ended"].forEach(ev =>
    video.addEventListener(ev, syncPlay));
  syncPlay();
  bar.querySelector("[data-seek-back]").onclick =
    () => seekTo(video.currentTime - 10);
  bar.querySelector("[data-seek-fwd]").onclick =
    () => seekTo(video.currentTime + 10);
  /* Volume na propria barra (foto 30/12 21:31: "faltou apenas onde
     aumentar e diminuir volume" -- a barra propria cobre os controles
     nativos, entao o volume nativo sumia). Botao silencia/liga e a
     barrinha ajusta; o nivel fica lembrado neste aparelho. */
  const volRange = bar.querySelector("[data-volume-range]");
  const muteBtn = bar.querySelector("[data-volume-mute]");
  try {
    const savedVol = Number(localStorage.getItem("maxflix-volume"));
    if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1
        && localStorage.getItem("maxflix-volume") !== null)
      video.volume = savedVol;
  } catch {}
  const syncVolume = () => {
    const pct = video.muted ? 0 : Math.round(video.volume * 100);
    volRange.value = String(pct);
    volRange.style.setProperty("--seek-pct", pct + "%");
    muteBtn.textContent = pct === 0 ? "🔇" : pct < 50 ? "🔉" : "🔊";
    muteBtn.setAttribute("aria-label",
      pct === 0 ? "Ligar o som" : "Silenciar");
  };
  volRange.addEventListener("input", () => {
    video.volume = Number(volRange.value) / 100;
    video.muted = video.volume === 0;
    try { localStorage.setItem("maxflix-volume", String(video.volume)); }
    catch {}
    syncVolume();
  });
  muteBtn.onclick = () => {
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 0.5;
    syncVolume();
  };
  video.addEventListener("volumechange", syncVolume);
  syncVolume();
  bar.addEventListener("click", (e) => e.stopPropagation());
  ["loadedmetadata", "durationchange", "timeupdate", "seeked",
    "emptied", "canplay", "play", "playing"].forEach(ev =>
    video.addEventListener(ev, sync));
  sync();
}
function attachPlayer(video, url, type, fallbackUrl, opts = {}) {
  // Embed oficial: iframe do fornecedor dentro da interface, sem
  // motor MSE/proxy/extensao. Falhou/bloqueou -> quem chamou troca
  // de fonte (a proxima pode ser HLS/DASH/MP4 normal).
  if (detectStreamFormat(url, type) === "embed") {
    video._maxflixAttachAbort?.abort(); // tentativa anterior morre
    return mountEmbedPlayer(video, url, opts);
  }
  destroyUniversalEngine();
  // Cada troca de canal/fonte registrava waiting/playing novos no
  // MESMO <video> sem remover os antigos: centenas de trocas =
  // centenas de closures vivas (vazamento, OOM 31/12 14:26). Um
  // AbortController por attach: o proximo attach cancela os do anterior.
  video._maxflixAttachAbort?.abort();
  const attachAbort = new AbortController();
  video._maxflixAttachAbort = attachAbort;
  // Resolve quando começa a tocar; rejeita se TODOS os motores e as
  // duas rotas falharem. Um motor nao conseguir NAO declara a fonte
  // morta: tenta o proximo motor na mesma URL, depois a rota reserva
  // (proxy assinado), e so entao quem chamou troca de fonte.
  return new Promise((resolve, reject) => {
    let settled = false, fatalNotified = false;
    // Fila automatica de rotas (30/12 23:03, "coloca dentro do site
    // que faca rodar automaticamente"): extensao -> proxy -> direto
    // HTTPS, sem o cliente escolher nem apertar nada. Reserva pode
    // ser URL ou promessa (proxy assinado buscado em paralelo).
    const fallbackQueue = (Array.isArray(fallbackUrl)
      ? fallbackUrl : [fallbackUrl]).filter(Boolean);
    let routeIndex = 0, currentViaExtension = false;
    let currentSrc = url, stallTimer = null, stallRetries = 0;
    const currentRoute = () => currentViaExtension ? "extension"
      : /\/stream-proxy\?/.test(currentSrc || "") ? "proxy" : "direct";
    const caps = playerCapabilities(video);
    // Registro do erro REAL de cada tentativa (motor, rota, formato,
    // diagnostico): sem isso o desktop so dizia "indisponivel" e nao
    // dava pra saber se era codec, CORS, rede ou autoplay.
    const attempts = [];
    const logAttempt = (engine, err) => {
      const diag = diagnosePlaybackError(err, currentSrc);
      const entry = { engine, format: detectStreamFormat(currentSrc, type),
        route: currentRoute(),
        error: String(err?.message || err || ""), kind: diag.kind,
        detail: diag.detail, at: Date.now() };
      attempts.push(entry);
      console.warn("MAXFLIX tentativa:", entry.engine, entry.kind,
        entry.error);
      try { opts.onAttempt?.(entry); } catch {}
      return entry;
    };
    // Tela preta no desktop (30/12 23:47): canplay/play() resolvido
    // NAO e sucesso se o video continua pausado (autoplay barrado) ou
    // sem imagem (videoWidth 0 = codec que o navegador nao decoda,
    // ex. HEVC no Chrome sem extensao). Antes isso resolvia como
    // "tocando", o carregando sumia e ficava o preto pausado com o
    // botao de play -- sem erro e sem trocar de fonte. Agora so
    // resolve com imagem andando; preto/pausado com dados tenta play
    // mutado uma vez e, persistindo, cai p/ proximo motor/rota/fonte.
    let blackTimer = null, blackSince = 0, blackMutedTried = false;
    let currentNextEngine = null;
    const ok = () => {
      if (settled) return;
      if (!video.paused && video.videoWidth > 0) {
        settled = true; clearTimeout(blackTimer);
        opts.onRoute?.(currentRoute()); resolve(); return;
      }
      if (!blackSince) blackSince = Date.now();
      clearTimeout(blackTimer);
      blackTimer = setTimeout(() => {
        if (settled) return;
        if (!video.paused && video.videoWidth > 0) return ok();
        if (video.paused && video.readyState >= 2 && !blackMutedTried) {
          blackMutedTried = true;
          if (!video.muted) video.muted = true;
          tryPlay(); return ok();
        }
        if (Date.now() - blackSince > 4000) {
          const err = Object.assign(new Error("tela-preta"),
            { details: video.paused ? "autoplay pausado sem imagem"
              : "codec decode sem imagem (videoWidth 0)" });
          if (currentNextEngine) currentNextEngine(err);
          else fail(err);
          return;
        }
        ok();
      }, 400);
    };
    const fail = (err) => {
      clearTimeout(stallTimer); clearTimeout(blackTimer);
      if (settled) { // já tocava e caiu de vez: troca de fonte sozinho
        if (opts.onFatal && !fatalNotified) { fatalNotified = true; opts.onFatal(); }
        else if (!opts.onFatal)
          toast("Transmissão indisponível agora. Tente outro canal.");
        return;
      }
      settled = true;
      const diag = diagnosePlaybackError(err, currentSrc);
      console.warn("MAXFLIX player:", diag.kind, diag.detail,
        "tentativas:", attempts);
      reject(Object.assign(new Error("transmissao_indisponivel"),
        { diagnosis: diag, attempts, caps }));
    };
    // Trocar de canal/fonte CANCELA esta tentativa: sem isto o abort
    // so removia listeners e o motor antigo continuava tentando
    // rotas/fontes e repintando a tela com o canal anterior
    // ("Carregando... fonte 5/5" do Animal Planet com o Cartoon
    // Network selecionado, 31/12 21:42).
    attachAbort.signal.addEventListener("abort", () => {
      if (settled) return; // ja tocando: quem trocou cuida da tela
      settled = true;
      clearTimeout(stallTimer); clearTimeout(blackTimer);
      clearTimeout(deadline);
      reject(Object.assign(new Error("cancelado"), { cancelled: true }));
    }, { once: true });
    video.onplaying = ok;
    video.oncanplay = ok; // ok() so resolve com imagem andando (anti tela preta)
    // Autoplay: no desktop o play() depois da busca assincrona perde o
    // gesto e o Chrome/Edge/Firefox barram com som (NotAllowedError).
    // Antes isso era dado como sucesso e ficava tela preta pausada.
    // Agora: tenta mutado (permitido), desmuta no primeiro gesto do
    // usuario; se nem mutado, espera o gesto sem declarar a fonte
    // morta. Mobile com gesto valido nao entra aqui.
    let autoplayMuted = false;
    const tryPlay = () => video.play().then(ok).catch(err => {
      if (err?.name !== "NotAllowedError" || settled) return;
      logAttempt("autoplay", err);
      if (!video.muted) {
        autoplayMuted = true; video.muted = true;
        const unmute = () => { if (autoplayMuted) {
          autoplayMuted = false; video.muted = false; } };
        document.addEventListener("pointerdown", unmute, { once: true });
        document.addEventListener("keydown", unmute, { once: true });
        video.play().then(ok).catch(() => {});
      } else {
        const gesture = () => { tryPlay(); };
        document.addEventListener("pointerdown", gesture, { once: true });
        document.addEventListener("keydown", gesture, { once: true });
        opts.onAutoplayBlocked?.();
      }
    });
    // Recuperacao de falha temporaria depois de tocando: travou >8s
    // sem avancar -> motor tenta recuperar (ate 3x) antes de trocar
    // de fonte. Nao mexe em pausa do usuario.
    const armStallWatch = (recover) => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        if (video.paused || video.ended) return;
        if (stallRetries >= 3) return fail(new Error("stall"));
        stallRetries++;
        try { recover(); } catch {}
        tryPlay(); armStallWatch(recover);
      }, 8000);
    };
    video.addEventListener("waiting", () => {
      if (settled && universalEngine?.recover)
        armStallWatch(universalEngine.recover);
    }, { signal: attachAbort.signal });
    video.addEventListener("playing", () => {
      clearTimeout(stallTimer); stallRetries = 0;
    }, { signal: attachAbort.signal });
    let deadline = null, deadlineAt = 0, deadlineExtensions = 0,
      deadlineExpire = null;
    // Prazo TOTAL da fonte/rota, compartilhado entre os motores: antes
    // cada motor que falhava ganhava o prazo cheio de novo e uma fonte
    // morta segurava o play por minutos (cadeia de 4 motores).
    const armDeadline = (ms, onExpire) => { clearTimeout(deadline);
      deadlineExpire = onExpire;
      if (!deadlineAt) deadlineAt = Date.now() + ms;
      const left = deadlineAt - Date.now();
      if (left <= 0) { if (!settled && video.readyState < 2) onExpire(); return; }
      deadline = setTimeout(() => {
        if (settled || video.readyState >= 2) return;
        onExpire();
      }, left); };
    // History no PC (30/12 23:10, toca no cel e nao no PC): a rota do
    // proxy e uma cadeia (master -> variante -> fragmento, cada um
    // uma ida ao servidor) e o prazo fixo de 9s matava a rota VIVA no
    // meio, declarando indisponivel. Erro explicito continua caindo
    // na hora (routeDead); progresso real (manifesto/fragmento
    // chegou) estende o prazo, no maximo 2x.
    const extendDeadline = () => {
      if (settled || !deadlineAt || deadlineExtensions >= 2) return;
      deadlineExtensions++;
      deadlineAt = Math.max(deadlineAt, Date.now() + 7000);
      clearTimeout(deadline);
      deadline = setTimeout(() => {
        if (settled || video.readyState >= 2) return;
        deadlineExpire?.();
      }, deadlineAt - Date.now());
    };

    const startHls = (src, nextEngine) => {
      ensureHls().then(() => {
        if (attachAbort.signal.aborted) return;
        if (!window.Hls?.isSupported()) return nextEngine(
          new Error("hls-unsupported"));
        destroyUniversalEngine();
        let netRetries = 0, mediaRetries = 0;
        const inst = new window.Hls({ capLevelToPlayerSize: true,
          ...(opts.useExtension && extensionPlayer() &&
              src === opts.extensionUrl && routeIndex === 0
            ? { loader: ExtensionLoader,
                maxflixHeaders: opts.headers || {} } : {}),
          capLevelOnFPSDrop: true, enableWorker: true,
          lowLatencyMode: false, startFragPrefetch: true,
          liveSyncDurationCount: 2, liveMaxLatencyDurationCount: 5,
          maxLiveSyncPlaybackRate: 1.5,
          maxBufferLength: perfProfile.bufferGoal,
          maxMaxBufferLength: perfProfile.bufferGoal * 2,
          backBufferLength: perfProfile.lowEnd ? 15 : 30,
          maxBufferHole: 0.5,
          abrEwmaDefaultEstimate: perfProfile.abrEstimate,
          manifestLoadingTimeOut: opts.live ? 9000 : 8000,
          manifestLoadingMaxRetry: 0,
          levelLoadingTimeOut: opts.live ? 9000 : 8000,
          levelLoadingMaxRetry: 1,
          fragLoadingTimeOut: opts.live ? 12000 : 10000,
          fragLoadingMaxRetry: 1,
          fragLoadingRetryDelay: 500 });
        hls = inst;
        universalEngine = { kind: "hls", destroy: () => inst.destroy(),
          recover: () => { inst.startLoad(); inst.recoverMediaError(); } };
        inst.loadSource(src); inst.attachMedia(video);
        tryPlay(); // play ja enfileirado: nao espera o MANIFEST_PARSED
        inst.on(window.Hls.Events.LEVEL_LOADED, () => extendDeadline());
        inst.on(window.Hls.Events.FRAG_LOADED, () => extendDeadline());
        inst.on(window.Hls.Events.MANIFEST_PARSED, (e, d) => {
          extendDeadline();
          // Portugues ja selecionado quando a fonte tem faixa PT:
          // audio PT primeiro; sem audio PT, legenda PT ligada.
          const pickPt = () => {
            const at = inst.audioTracks || [];
            const ai = at.findIndex(t => isPtLang(t.lang)
              || /portugu|dublado/i.test(t.name || ""));
            if (ai >= 0 && inst.audioTrack !== ai) inst.audioTrack = ai;
            if (ai < 0) {
              const st = inst.subtitleTracks || [];
              const si = st.findIndex(t => isPtLang(t.lang)
                || /portugu/i.test(t.name || ""));
              if (si >= 0) { inst.subtitleTrack = si;
                inst.subtitleDisplay = true; }
            }
          };
          pickPt();
          inst.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, pickPt);
          inst.on(window.Hls.Events.SUBTITLE_TRACKS_UPDATED, pickPt);
          const levels = d?.levels || inst.levels || [];
          // Desktop sem H.265 (Chrome/Edge sem extensao HEVC, Firefox):
          // nivel HEVC so da tela preta/erro de decode. Se TODOS os
          // niveis sao codec nao decodavel, falha rapido pro proximo
          // motor/fonte em vez de queimar o prazo; se ha nivel
          // decodavel, o ABR fica teto nele (autoLevelCapping).
          const playable = levels.map((l, i) => i)
            .filter((i) => codecPlayable(
              levels[i].videoCodec || levels[i].codecs, caps));
          if (levels.length && !playable.length && !settled)
            return nextEngine(Object.assign(
              new Error("codec-nao-suportado"),
              { details: "codec decode hevc" }));
          if (playable.length && playable.length < levels.length)
            inst.autoLevelCapping = Math.max(...playable);
          // Area do Cliente em 720p (dono 31/12 14:42), so ela:
          // teto no maior nivel ate 720p; sem nivel <=720, o menor.
          if (opts.maxHeight && levels.length) {
            const under = playable.filter((i) =>
              (levels[i].height || 0) <= opts.maxHeight);
            const cap = under.length ? Math.max(...under)
              : Math.min(...playable);
            inst.autoLevelCapping = Math.min(
              inst.autoLevelCapping ?? cap, cap);
            inst.nextLevel = cap;
          }
          let start = -1;
          levels.forEach((l, i) => {
            if (!playable.includes(i)) return;
            if ((l.height || 0) <= perfProfile.startHeight && (l.bitrate || 0) <= perfProfile.startBitrate &&
                (start < 0 || (l.bitrate || 0) > (levels[start].bitrate || 0)))
              start = i;
          });
          if (start >= 0 && levels.length > 1) inst.nextLevel = start;
          mountUniversalControls(video, {
            qualities: () => [{ value: -1, label: "Qualidade: Auto" },
              ...levels.map((l, i) => ({ value: i,
                label: (l.height ? l.height + "p" : Math.round((l.bitrate||0)/1000) + " kbps") }))],
            quality: () => inst.autoLevelEnabled ? -1 : inst.currentLevel,
            setQuality: (v) => { inst.currentLevel = v; },
            audios: () => (inst.audioTracks || []).map((t, i) =>
              ({ value: i, label: "Áudio: " + trackName(t, i) })),
            audio: () => inst.audioTrack,
            setAudio: (v) => { inst.audioTrack = Number(v); },
            subtitles: () => (inst.subtitleTracks || []).map((t, i) =>
              ({ value: i, label: "Legenda: " + trackName(t, i) })),
            subtitle: () => inst.subtitleTrack >= 0 ? inst.subtitleTrack : "",
            setSubtitle: (v) => { inst.subtitleTrack = v === "" ? -1 : Number(v);
              inst.subtitleDisplay = v !== ""; },
          });
          tryPlay();
        });
        inst.on(window.Hls.Events.ERROR, (e, d) => {
          if (!d.fatal) return;
          const H = window.Hls;
          const diag = diagnosePlaybackError(
            { details: d.details, status: d.response?.code }, src);
          console.warn("MAXFLIX hls:", diag.kind, d.details);
          if (d.type === H.ErrorTypes.NETWORK_ERROR && netRetries < 1
              && settled) {
            netRetries++; setTimeout(() => inst.startLoad(), 500);
          } else if (d.type === H.ErrorTypes.MEDIA_ERROR
              && mediaRetries < 2) {
            mediaRetries++;
            if (mediaRetries === 2) inst.swapAudioCodec();
            inst.recoverMediaError();
          } else if (!settled) nextEngine(
            Object.assign(new Error(d.details || "hls"),
              { status: d.response?.code,
                routeDead: d.type === H.ErrorTypes.NETWORK_ERROR }));
          else fail(new Error(d.details || "hls"));
        });
      }, () => nextEngine(new Error("hls_load")));
    };

    const startShaka = (src, nextEngine) => {
      ensureShaka().then(async (shaka) => {
        if (attachAbort.signal.aborted) return;
        try {
          shaka.polyfill?.installAll?.();
          if (!shaka.Player.isBrowserSupported())
            return nextEngine(new Error("shaka-unsupported"));
          destroyUniversalEngine();
          const player = new shaka.Player();
          await player.attach(video);
          universalEngine = { kind: "shaka",
            destroy: () => player.destroy(),
            recover: () => player.retryStreaming?.() };
          player.configure({
            // Codec que este navegador decoda primeiro: HEVC so na
            // frente com hardware eficiente; sem H.265, avc1 manda e
            // o Shaka nem escolhe variante que daria tela preta.
            preferredVideoCodecs: caps.hevc && caps.hwHevc
              ? ["hev1", "hvc1", "avc1"] : ["avc1", "hev1", "hvc1"],
            preferredAudioCodecs: caps.aac ? ["mp4a"] : [],
            preferredAudioLanguage: "pt",
            preferredTextLanguage: "pt",
            streaming: { retryParameters: { maxAttempts: 2,
              baseDelay: 500, backoffFactor: 2 },
              bufferingGoal: perfProfile.bufferGoal, rebufferingGoal: 1 },
            manifest: { retryParameters: { maxAttempts: 2,
              baseDelay: 500, backoffFactor: 2 } },
            abr: { enabled: true,
              defaultBandwidthEstimate: perfProfile.abrEstimate,
              restrictions: { maxHeight: perfProfile.maxHeight } },
          });
          if (opts.headers && (opts.headers.referer || opts.headers.userAgent)
              && !opts.useExtension) {
            // Referer/User-Agent sao proibidos de forjar no navegador;
            // quem precisa disso vai pela extensao/proxy. Aqui so
            // cabecalhos permitidos da fonte autorizada.
          }
          player.addEventListener("error", (e) => {
            const detail = e?.detail || {};
            const diag = diagnosePlaybackError(
              { status: detail.data?.[1],
                details: "shaka " + (detail.category || "") + " " +
                  (detail.code || "") }, src);
            console.warn("MAXFLIX shaka:", diag.kind, diag.detail);
            if (!settled) nextEngine(Object.assign(
              new Error("shaka-" + (detail.code || "")),
              { routeDead: detail.category === 1 }));
            else if (detail.severity === 2) fail(new Error("shaka"));
          });
          tryPlay(); // enfileira o play enquanto o manifesto carrega
          await player.load(src);
          mountUniversalControls(video, {
            qualities: () => {
              const tracks = player.getVariantTracks?.() || [];
              const heights = [...new Set(tracks.map(t => t.height)
                .filter(Boolean))].sort((a, b) => b - a);
              return [{ value: -1, label: "Qualidade: Auto" },
                ...heights.map(h => ({ value: h, label: h + "p" }))];
            },
            quality: () => player.getConfiguration?.().abr?.enabled ? -1 : "",
            setQuality: (v) => {
              if (v < 0) { player.configure({ abr: { enabled: true } }); return; }
              player.configure({ abr: { enabled: false } });
              const track = (player.getVariantTracks?.() || [])
                .filter(t => t.height === v)
                .sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))[0];
              if (track) player.selectVariantTrack(track, true);
            },
            audios: () => (player.getAudioLanguages?.() || [])
              .map(l => ({ value: l,
                label: "Áudio: " + (langName(l) || (l === "und" ? "padrão" : l)) })),
            audio: () => player.getVariantTracks?.()
              .find(t => t.active)?.language || "",
            setAudio: (v) => player.selectAudioLanguage?.(v),
            subtitles: () => (player.getTextLanguages?.() || [])
              .map(l => ({ value: l,
                label: "Legenda: " + (langName(l) || (l === "und" ? "padrão" : l)) })),
            subtitle: () => player.isTextTrackVisible?.()
              ? (player.getTextTracks?.().find(t => t.active)?.language || "") : "",
            setSubtitle: (v) => {
              if (!v) { player.setTextTrackVisibility?.(false); return; }
              player.selectTextLanguage?.(v);
              player.setTextTrackVisibility?.(true);
            },
          });
          tryPlay();
        } catch (err) {
          if (!settled) nextEngine(err); else fail(err);
        }
      }, () => nextEngine(new Error("shaka_load")));
    };

    const startMpegts = (src, nextEngine) => {
      ensureMpegts().then((mpegts) => {
        if (attachAbort.signal.aborted) return;
        if (!mpegts?.isSupported?.())
          return nextEngine(new Error("mpegts-unsupported"));
        destroyUniversalEngine();
        const isFlv = /\.flv($|\?)/i.test(src);
        const player = mpegts.createPlayer(
          { type: isFlv ? "flv" : "mpegts", isLive: !!opts.live, url: src },
          { enableWorker: true, enableStashBuffer: true,
            stashInitialSize: (perfProfile.lowEnd ? 192 : 384) * 1024, lazyLoad: false,
            liveBufferLatencyChasing: true,
            liveBufferLatencyMaxLatency: 5,
            liveBufferLatencyMinRemain: 1 });
        universalEngine = { kind: "mpegts",
          destroy: () => { try { player.pause(); player.unload();
            player.detachMediaElement(); player.destroy(); } catch {} },
          recover: () => { try { player.unload(); player.load(); } catch {} } };
        player.on(mpegts.Events.ERROR, (kind, detail, info) => {
          const diag = diagnosePlaybackError(
            { status: info?.code, details: "segmento " + kind + " " + detail }, src);
          console.warn("MAXFLIX mpegts:", diag.kind, diag.detail);
          if (!settled) nextEngine(Object.assign(
            new Error("mpegts-" + detail), { routeDead: true }));
          else fail(new Error("mpegts"));
        });
        player.attachMediaElement(video);
        player.load();
        mountUniversalControls(video, {});
        tryPlay();
      }, () => nextEngine(new Error("mpegts_load")));
    };

    const startNative = (src, nextEngine) => {
      destroyUniversalEngine();
      universalEngine = { kind: "native", destroy: () => {},
        recover: () => { const t = video.currentTime;
          video.load(); video.currentTime = t; } };
      video.onerror = () => {
        const err = Object.assign(new Error(
          "native-" + (video.error?.code || "?")),
          { details: video.error?.code === 3 ? "codec decode"
            : video.error?.code === 4 ? "codec unsupported" : "rede" });
        if (!settled) nextEngine(err); else fail(err);
      };
      // Faixas nativas do arquivo (audio/legenda embutidos): lista
      // com idioma e troca de verdade onde o navegador expoe
      // (Safari audioTracks); portugues ja selecionado se existir.
      const aTracks = [...(video.audioTracks || [])];
      const ptAudio = aTracks.findIndex(t => isPtLang(t.language)
        || /portugu|dublado/i.test(t.label || ""));
      if (ptAudio >= 0) aTracks.forEach((t, i) => t.enabled = i === ptAudio);
      const subs = [...(video.textTracks || [])]
        .filter(t => t.kind === "subtitles" || t.kind === "captions")
        .map((t, i) => ({ value: i,
          label: "Legenda: " + trackName(t, i) }));
      if (ptAudio < 0) {
        const all = [...(video.textTracks || [])];
        const ptSub = all.findIndex(t =>
          (t.kind === "subtitles" || t.kind === "captions")
          && (isPtLang(t.language) || /portugu/i.test(t.label || "")));
        if (ptSub >= 0) all.forEach((t, i) =>
          t.mode = i === ptSub ? "showing" : "disabled");
      }
      if (aTracks.length || subs.length) mountUniversalControls(video, {
        audios: () => aTracks.map((t, i) =>
          ({ value: i, label: "Áudio: " + trackName(t, i) })),
        audio: () => Math.max(0, aTracks.findIndex(t => t.enabled)),
        setAudio: (v) => aTracks.forEach((t, i) =>
          t.enabled = String(i) === String(v)),
        subtitles: () => subs,
        subtitle: () => [...video.textTracks]
          .findIndex(t => t.mode === "showing"),
        setSubtitle: (v) => [...video.textTracks].forEach((t, i) =>
          t.mode = String(i) === String(v) ? "showing" : "disabled"),
      });
      video.src = src; tryPlay();
    };

    const starters = { hls: startHls, shaka: startShaka,
      mpegts: startMpegts, native: startNative };
    const loadRoute = (src) => {
      currentSrc = src; deadlineAt = 0; deadlineExtensions = 0; // rota reserva: prazo novo
      const format = detectStreamFormat(src, type);
      let chain = engineChain(format, video, caps);
      // Rota da extensao: HLS busca pelo loader da extensao; DASH/
      // MPEG-TS/MP4 HTTPS vao direto do PC depois do extArm (CORS+
      // Referer/UA liberados pela extensao). HTTP continua so HLS
      // pelo loader (mixed content) ou proxy de reserva.
      const viaExtension = opts.useExtension && extensionPlayer() &&
        src === opts.extensionUrl && routeIndex === 0;
      currentViaExtension = !!viaExtension;
      if (viaExtension && !/^https:/i.test(src)) chain = ["hls"];
      let idx = 0;
      const budget = routeIndex < fallbackQueue.length
        ? Math.min(opts.firstTimeoutMs || opts.timeoutMs || 30000,
            opts.live ? 7000 : 14000)
        : Math.min(opts.timeoutMs || 30000, opts.live ? 8000 : 30000);
      const nextEngine = (err) => {
        if (attachAbort.signal.aborted) return;
        if (settled) return fail(err);
        logAttempt(chain[Math.min(idx, chain.length - 1)], err);
        // TV rapido (30/12 22:45, History no PC): erro de rede na rota
        // (CORS, 403/502 do proxy, manifesto morto) nao se resolve
        // trocando de motor na MESMA URL -- shaka/nativo so queimavam
        // o prazo "conferindo". Pula direto p/ a rota reserva/fonte.
        // Erro de codec/midia continua tentando o proximo motor.
        if (err?.routeDead) idx = chain.length - 1;
        idx++;
        if (idx < chain.length) {
          console.warn("MAXFLIX motor", chain[idx - 1], "falhou, tentando",
            chain[idx], diagnosePlaybackError(err, src).kind);
          armDeadline(budget, () => nextEngine(new Error("timeout")));
          starters[chain[idx]](src, nextEngine);
        } else if (routeIndex < fallbackQueue.length) {
          const reserve = fallbackQueue[routeIndex++];
          Promise.resolve(reserve).then((fb) => {
            if (settled) return;
            // Mesma URL depois da extensao = direto no navegador:
            // rota diferente, vale tentar antes de desistir.
            if (fb && (fb !== src || viaExtension)) loadRoute(fb);
            else if (routeIndex < fallbackQueue.length) nextEngine(err);
            else fail(err);
          }, () => {
            if (routeIndex < fallbackQueue.length) nextEngine(err);
            else fail(err);
          });
        } else fail(err);
      };
      currentNextEngine = nextEngine;
      armDeadline(budget, () => nextEngine(new Error("timeout")));
      if (viaExtension && format !== "hls")
        extArm(src, opts.headers || {}).then(() => {
          if (!settled) starters[chain[0]](src, nextEngine); });
      else starters[chain[0]](src, nextEngine);
    };
    loadRoute(url);
  });
}
// Rota que funcionou neste aparelho (direto x proxy) entra primeiro:
// HTTPS sem CORS não fica falhando de novo a cada clique no canal.
function routePref(id) {
  try { return JSON.parse(localStorage.getItem("maxflix_route_pref") || "{}")[id]; }
  catch { return null; }
}
function saveRoutePref(id, route) {
  try {
    const pref = JSON.parse(localStorage.getItem("maxflix_route_pref") || "{}");
    pref[id] = route;
    safeSetLocal("maxflix_route_pref", JSON.stringify(pref));
  } catch { /* preferência é só otimização */ }
}
// SEM sondagem/corrida direto x proxy (History abria no APK e nao no
// PC, 30/12 18:52): a corrida abria DUAS conexoes ao mesmo tempo no
// fornecedor (fetch direto + fetch no proxy) e depois o player abria
// a terceira. Provedor IPTV costuma aceitar 1 conexao por conta/IP:
// a sondagem queimava a sessao/token e a transmissao de verdade
// morria. No APK (uma conexao direta) tocava. Agora e uma rota por
// vez, igual ao nativo: proxy primeiro (resolve CORS/mixed content),
// direto como reserva se o proxy falhar ou estourar o prazo -- e a
// rota que provou tocar neste aparelho continua entrando primeiro.
function routeOrder(d, srcId) {
  if (!d.proxy_url || d.proxy_url === d.url) return [d.url, null];
  // HTTP direto em site HTTPS e mixed content: so o proxy entrega.
  if (!/^https:/i.test(d.url || "")) return [d.proxy_url, null];
  const pref = routePref(srcId);
  if (pref === "direct") return [d.url, d.proxy_url];
  if (pref === "proxy") return [d.proxy_url, d.url];
  if (d.type === "file") return [d.url, d.proxy_url];
  return [d.proxy_url, d.url];
}

// Extensao do Chrome (Player do PC, 30/12 20:24): no PC o navegador
// barra canal HTTPS sem CORS e canal HTTP (mixed content) e a fonte
// viva caia em "Transmissao indisponivel" (Fish TV, 12 fontes), mas
// no APK tocava liso porque o player nativo busca direto do aparelho.
// Com a extensao instalada, o site pede playlist/fragmentos por ela:
// ela busca DIRETO do computador do cliente (mesmo IP, uma conexao
// so, igual ao APK) e devolve os bytes pro Hls.js. A fonte continua
// entregue pelo servidor so p/ assinante; sem extensao, nada muda.
// Deteccao AO VIVO (30/12 22:59, "auto extensao dentro do site"):
// o site percebe a extensao sozinho (atributo + pong), usa sem o
// cliente apertar nada e, sem ela, segue automatico pelo servidor.
// O Chrome nao deixa site instalar extensao sozinho -- isso so na
// Chrome Web Store; aqui a ponte e automatica depois de instalada.
let extVersion = (typeof document !== "undefined"
  ? document.documentElement.dataset.maxflixExtension || "" : "");
const extensionPlayer = () => extVersion;
function pingExtension() {
  try { window.postMessage({ __maxflixExt: 1, kind: "ping" },
    location.origin); } catch {}
}
// Automatico dentro do site (30/12 23:03): no primeiro play do PC o
// site espera so um instante a ponte responder antes de escolher a
// rota; se ela aparecer durante uma falha, quem chamou tenta de novo
// sozinho. Sem extensao, segue pelo proxy/direto/embed sem travar.
let extProbeDone = false;
function waitForExtension(ms = 350, force = false) {
  if (extensionPlayer()) return Promise.resolve(true);
  const desktop = typeof matchMedia !== "undefined" &&
    matchMedia("(pointer: fine)").matches && innerWidth >= 900;
  if (!desktop || (extProbeDone && !force)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = (ok) => { extProbeDone = true;
      document.removeEventListener("maxflix-extension", onExt);
      clearTimeout(timer); resolve(ok); };
    const onExt = () => done(true);
    const timer = setTimeout(() => done(!!extensionPlayer()), ms);
    document.addEventListener("maxflix-extension", onExt);
    pingExtension();
  });
}
const extPending = new Map();
let extSeq = 0;
if (typeof window !== "undefined") {
  window.addEventListener("message", (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const msg = e.data;
  if (!msg || msg.__maxflixExt !== 1) return;
  if (msg.kind === "pong" && msg.version) {
    const changed = extVersion !== msg.version;
    extVersion = msg.version;
    document.documentElement.dataset.maxflixExtension = extVersion;
    if (changed) document.dispatchEvent(
      new CustomEvent("maxflix-extension", { detail: extVersion }));
    if (msg.id == null) return;
  }
  if (msg.id == null) return;
  const p = extPending.get(msg.id);
  if (!p) return;
  if (msg.kind === "head") { p.status = msg.status; p.finalUrl = msg.finalUrl; }
  else if (msg.kind === "chunk") {
    const bin = atob(msg.data), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    p.chunks.push(bytes); p.loaded += bytes.length;
  } else if (msg.kind === "done") {
    extPending.delete(msg.id);
    const all = new Uint8Array(p.loaded);
    let off = 0;
    for (const c of p.chunks) { all.set(c, off); off += c.length; }
    p.resolve({ status: p.status || 200, finalUrl: p.finalUrl,
      data: all.buffer, loaded: p.loaded });
  } else if (msg.kind === "error") {
    extPending.delete(msg.id);
    p.reject(Object.assign(new Error(msg.message || "extensao"),
      { code: msg.code || 0 }));
  } else if (msg.kind === "arm-ok" || msg.kind === "arm-error") {
    extPending.delete(msg.id);
    p.resolve(msg.kind === "arm-ok");
  }
  });
  pingExtension();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) pingExtension(); });
  window.addEventListener("focus", pingExtension);
}
// Prepara o host na extensao (CORS + Referer/UA) antes do play:
// DASH/MPEG-TS/MP4 HTTPS tocam direto do PC, nao so HLS.
function extArm(url, headers = {}) {
  if (!extensionPlayer() || !/^https:/i.test(url || ""))
    return Promise.resolve(false);
  return new Promise((resolve) => {
    const id = ++extSeq;
    const timer = setTimeout(() => {
      extPending.delete(id); resolve(false); }, 1500);
    extPending.set(id, { chunks: [], loaded: 0,
      resolve: (v) => { clearTimeout(timer); resolve(!!v); },
      reject: () => { clearTimeout(timer); resolve(false); } });
    window.postMessage({ __maxflixExt: 1, kind: "arm", id, url,
      headers }, location.origin);
  });
}
function extFetch(url, { headers = {}, range = null, timeoutMs = 20000 } = {}) {
  let myId = 0;
  const promise = new Promise((resolve, reject) => {
    const id = myId = ++extSeq;
    const timer = setTimeout(() => {
      if (!extPending.delete(id)) return;
      window.postMessage({ __maxflixExt: 1, kind: "abort", id }, location.origin);
      reject(Object.assign(new Error("timeout"), { code: 0, timeout: true }));
    }, timeoutMs + 5000);
    extPending.set(id, { chunks: [], loaded: 0, status: 0, finalUrl: url,
      resolve: (r) => { clearTimeout(timer); resolve(r); },
      reject: (err) => { clearTimeout(timer); reject(err); } });
    window.postMessage({ __maxflixExt: 1, kind: "fetch", id, url,
      headers, range, timeoutMs }, location.origin);
  });
  // Abort de verdade: trocar de canal nao deixa a extensao baixando
  // o canal velho e queimando a unica conexao do fornecedor.
  promise.abort = () => { if (extPending.delete(myId))
    window.postMessage({ __maxflixExt: 1, kind: "abort", id: myId },
      location.origin); };
  return promise;
}
// Loader do Hls.js via extensao: mesma interface do loader padrao,
// mas quem busca e a extensao (direto do PC, sem CORS/mixed content).
class ExtensionLoader {
  constructor(config) { this.config = config || {}; this.aborted = false; }
  load(context, config, callbacks) {
    const start = performance.now();
    const stats = { aborted: false, loaded: 0, total: 0, retry: 0,
      chunkCount: 0, bwEstimate: 0,
      loading: { start, first: 0, end: 0 },
      parsing: { start: 0, end: 0 }, buffering: { start: 0, first: 0, end: 0 },
      trequest: start, tfirst: 0, tload: 0 };
    this.stats = stats;
    const range = context.rangeEnd > 0
      ? [context.rangeStart || 0, context.rangeEnd - 1] : null;
    this.request = extFetch(context.url, {
      headers: { ...(this.config.maxflixHeaders || {}),
        ...(context.headers || {}) },
      range, timeoutMs: config?.timeout || 20000,
    }).then((r) => {
      if (this.aborted) return;
      const now = performance.now();
      stats.loading.first = stats.tfirst = start;
      stats.loading.end = stats.tload = now;
      stats.loaded = stats.total = r.loaded;
      stats.bwEstimate = r.loaded > 0
        ? (r.loaded * 8000) / Math.max(now - start, 1) : 0;
      const data = context.responseType === "text"
        ? new TextDecoder().decode(r.data) : r.data;
      callbacks.onSuccess({ url: r.finalUrl || context.url, data },
        stats, context);
    }).catch((err) => {
      if (this.aborted) return;
      stats.loading.end = stats.tload = performance.now();
      if (err?.timeout) callbacks.onTimeout(stats, context);
      else callbacks.onError({ code: err?.code || 0,
        text: String(err?.message || err) }, context);
    });
  }
  abort() { this.aborted = true; if (this.stats) this.stats.aborted = true;
    try { this.request?.abort?.(); } catch {} }
  destroy() { this.abort(); }
}

// Player nativo do APK (ExoPlayer): dentro do app, quem toca e a tela
// nativa, direto do aparelho (sem CORS/mixed content/proxy no meio).
// No navegador comum a ponte nao existe e tudo segue no player web (v69).
function nativePlayer() {
  try { return window.MaxFlixNative?.isNative?.() ? window.MaxFlixNative : null; }
  catch { return null; }
}
if (nativePlayer()?.downloadOffline)
  document.querySelectorAll("[data-native-downloads]").forEach(a => a.hidden = false);
const nativeWindows = () => {
  try { return nativePlayer()?.platform?.() === "windows"; }
  catch { return false; }
};
if (nativePlayer()) { document.documentElement.classList.add("native-app");
  if (nativeWindows()) document.documentElement.classList.add("native-windows");
  // Desktop abre no Inicio (dono 01/01 23:02: abria direto na TV e
  // nao dava pra sair pra Filmes/Series). APK segue abrindo na TV.
  if (!nativeWindows())
    document.querySelectorAll("[data-home-link]").forEach(a => a.href = "#/tv"); }
// Celular no APK (30/12 20:11): a tela de TV abre igual a primeira
// foto dele -- so a lista de canais, sem o preview/controles acima
// (segunda foto) e sem a seta na borda. Tocar num canal abre o
// player nativo deitado; no navegador do celular o preview fica.
// Desktop 1.0.22+: a parte da TV e NATIVA (guia/HUD/pilulas
// desenhadas pelo app, igual ao celular aprovado), nao WebView.
// App antigo sem nativeTv segue na guia web de antes.
const nativeDesktopTv = () => {
  try { return nativePlayer()?.nativeTv?.() === true; } catch { return false; }
};
const nativeListOnly = () => !!nativePlayer() &&
  matchMedia("(orientation: portrait) and (max-width: 900px)").matches;
// Lista de canais que vai JUNTO pro player nativo (aba esquerda do
// player aberto, pedido 30/12 19:51): so id/nome/numero/categoria,
// NENHUMA url -- a fonte do canal escolhido continua sendo entregue
// pelo servidor quando ele toca no canal (o player pede por
// MaxFlixNativeChannelRequest e troca sem fechar). Janela de 400 em volta do atual p/ nao estourar o
// limite do Intent com a grade inteira (2,5 mil canais).
function nativeChannelWindow(item) {
  try {
    const fromGuide = tvGuide?.nativeChannels?.(item?.id);
    if (fromGuide?.length) return fromGuide;
  } catch { /* guia ainda nao montada */ }
  const all = (channelCatalog || []).filter((i) => i.accessible !== false);
  const idx = all.findIndex((i) => String(i.id) === String(item?.id));
  if (idx < 0) return [];
  const start = Math.max(0, Math.min(idx - 200, all.length - 400));
  const favs = tvFavorites();
  const out = all.slice(start, start + 400).map((i, n) => ({
    id: String(i.id), name: i.name || "Canal", number: start + n + 1,
    category: i.category || "", logo_url: cleanLogoUrl(i.logo_url),
    favorite: favs.has(i.uid) || favs.has(String(i.id)),
    current: String(i.id) === String(item?.id) }));
  out.total = all.length;
  out.categories = [...new Set(all.map((i) => i.category).filter(Boolean))].sort();
  return out;
}
async function buildNativePayload(item, sources, order) {
  // Abertura rapida (31/12 14:16, Fish TV 12 fontes): a primeira fonte
  // (a que funcionou neste aparelho) e esperada; as reservas so entram
  // se entregarem em ate 2,5s -- a mais lenta nao segura o player.
  // Entrega e so metadado do servidor, nenhuma conexao na fonte.
  const pending = order.map(async (idx) => {
    try { return await deliverMaterial(sources[idx].id); } catch { return null; }
  });
  // Sem teto, a primeira entrega pendurada segurava a tela pra
  // sempre (fn nao tem timeout). 12s e cai pras reservas/erro visivel.
  const first = await withTimeout(pending[0], 12000, "entrega_timeout")
    .catch(() => null);
  const rest = await Promise.race([
    Promise.all(pending.slice(1)),
    new Promise((r) => setTimeout(() => r(null), 2500))]);
  const deliveries = [first, ...(rest || pending.slice(1).map(() => null))];
  // Embed nao toca no ExoPlayer: fica fora do payload nativo; se so
  // houver embed, quem chamou cai para o iframe na WebView/site.
  const list = deliveries.map((d, i) => d && ({ d, src: sources[order[i]] }))
    .filter(Boolean)
    .filter(({ d }) => detectStreamFormat(d.embed_url || d.original_url || d.url,
      d.type) !== "embed")
    .map(({ d, src }) => ({
    original_url: d.original_url || "", url: d.url || "",
    proxy_url: d.proxy_url || "", type: d.type || "", proxied: !!d.proxied,
    referer: d.referer || src?.referer || "",
    user_agent: d.user_agent || src?.user_agent || "" }));
  if (!list.length)
    throw new Error(deliveries.some(Boolean) ? "embed_only" : "sem_fonte_entregue");
  const chans = item?.kind === "channel" ? nativeChannelWindow(item) : [];
  const cur = chans.find((c) => c.current) || {};
  const hm = (d) => { try { return new Date(d).toLocaleTimeString("pt-BR",
    { hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };
  const [epgNow, epgNext] = epgNowNext(item);
  return {
    title: item?.display_name || cleanDisplayName(item?.name) || deliveries.find(Boolean)?.name || "MaxFlix TV",
    live: item?.kind === "channel", sources: list,
    max_height: item?.max_height || 0,
    current_id: item?.id != null ? String(item.id) : "",
    channels: chans, channels_total: chans.total || chans.length,
    categories: chans.categories || [],
    // Info do canto esquerdo inferior do player (numero/nome/programa):
    info: {
      number: cur.number || 0,
      category: item?.category || cur.category || "",
      logo_url: cleanLogoUrl(item?.logo_url),
      program: epgNow?.title || "",
      program_time: epgNow ? hm(epgNow.starts_at) + "\u2013" + hm(epgNow.ends_at) : "",
      program_next: epgNext?.title || "",
      source_count: sources.length,
    } };
}
async function playNativeSources(item, sources, order) {
  const payload = await buildNativePayload(item, sources, order);
  nativePlayer().play(JSON.stringify(payload));
  return { index: order[0], total: sources.length,
    source: sources[order[0]], name: item?.name };
}
// Troca de canal DIRETO no player aberto (30/12 20:04): o player nativo
// continua aberto tocando o canal atual e pede o novo por aqui; o site
// (escondido atras do player) pede a fonte ao servidor e devolve pela
// ponte deliverChannel -- sem fechar o player, sem voltar pra guia.
let nativeChannelSeq = 0;
if (typeof window !== "undefined")
window.MaxFlixNativeChannelRequest = async (id) => {
  const mySeq = ++nativeChannelSeq;
  const bridge = nativePlayer();
  try {
    const item = tvGuide?.findChannelItem?.(id)
      || (channelCatalog || []).find((i) => String(i.id) === String(id))
      || catalog.find((i) => String(i.id) === String(id));
    if (!item || item.accessible === false) throw new Error("sem_canal");
    tvGuide?.syncCurrent?.(id);
    const sources = orderedSources(item);
    const order = sources.map((_, i) => i);
    const payload = await buildNativePayload(
      { ...item, kind: "channel",
        max_height: route() === "area-cliente" ? 720 : 0 }, sources, order);
    if (mySeq !== nativeChannelSeq) return; // ja pediu outro canal
    bridge?.deliverChannel?.(JSON.stringify(payload));
  } catch (e) {
    if (mySeq !== nativeChannelSeq) return;
    bridge?.channelError?.(JSON.stringify(
      { channel_id: String(id), error: String(e?.message || e) }));
  }
};
// Player pede os canais de uma categoria fora da janela carregada:
// devolve pela ponte deliverChannels e ele mescla na guia aberta,
// sem fechar nem travar o video (31/12 13:02).
if (typeof window !== "undefined")
window.MaxFlixNativeCategoryRequest = (cat) => {
  const bridge = nativePlayer();
  try {
    const data = tvGuide?.categoryChannels?.(String(cat || ""));
    if (data) bridge?.deliverChannels?.(JSON.stringify({
      title: "MaxFlix TV", live: true, sources: [], ...data }));
  } catch { /* guia ainda carregando: filtro local segue valendo */ }
};
// Troca automática de fonte: tenta cada fonte vinculada ao canal
// (direto -> proxy -> próxima fonte) até uma tocar, sem o usuário
// fazer nada. startAfterId = continuar depois da fonte que caiu;
// wrap = botão manual de fonte volta para a primeira.
async function playSources(video, item, { startAfterId = null, wrap = false, maxHeight = 0, inline = false, preview = false,
    onAttempt = null, onSwitch = null, isCurrent = () => true } = {}) {
  const sources = orderedSources(item);
  let start = 0;
  if (startAfterId != null) {
    const i = sources.findIndex((x) => String(x.id) === String(startAfterId));
    start = i >= 0 ? i + 1 : 0;
  }
  const order = [];
  for (let n = 0; n < sources.length; n++) {
    const idx = start + n;
    if (idx < sources.length) order.push(idx);
    else if (wrap) order.push(idx - sources.length);
  }
  // inline (Area do Cliente 31/12 14:47): toca so dentro da area
  // da pagina, sem abrir o player nativo em tela cheia.
  if (!inline && nativePlayer() && order.length) {
    try { return await playNativeSources(item, sources, order); }
    catch (e) { if (!/embed_only/.test(e?.message || "")) throw e;
      /* so embed oficial: toca em iframe aqui mesmo (WebView) */ }
  }
  const attemptPass = async (tryOrder) => {
   // Reservas pre-entregues em paralelo (so metadado, sem conectar na
   // fonte -- provedor de conexao unica nao e queimado): se a atual
   // cair, a proxima ja esta na mao, sem esperar o servidor de novo.
   tryOrder.slice(1, 4).forEach((i) =>
     deliverMaterial(sources[i].id).catch(() => {}));
   let lastErr = null;
   for (const idx of tryOrder) {
    const src = sources[idx];
    if (!isCurrent()) return null;
    onAttempt?.(idx, sources.length, src);
    try {
      // Entrega sem prazo travava o "Carregando..." pra sempre se o
      // servidor nao respondesse: teto de 12s e troca de fonte.
      const d = await withTimeout(deliverMaterial(src.id), 12000,
        "entrega_timeout");
      if (!isCurrent()) return null;
      // Canal com incorporacao oficial: iframe direto do fornecedor,
      // sem proxy assinado nem extensao (nao e stream p/ buscar).
      const embedUrl = d.type === "embed" || d.embed_url
        ? (d.embed_url || d.original_url || d.url) : null;
      if (embedUrl && detectStreamFormat(embedUrl, d.type) === "embed") {
        await attachPlayer(video, embedUrl, "embed", null, {
          live: item?.kind === "channel", timeoutMs: 15000,
          title: item?.display_name || item?.name || d.name || "Canal" });
        if (!isCurrent()) return null;
        saveSourcePref(item, src.id);
        return { index: idx, total: sources.length, source: src,
          name: d.name, embed: true };
      }
      let [firstUrl, fallbackUrl] = await routeOrder(d, src.id);
      // Previa = mesmo link da tela cheia (dono 31/12 22:04/22:06):
      // tela cheia nativa abre original_url DIRETO primeiro; a previa
      // web tentava o proxy primeiro e nao abria (Cartoon Network).
      // Agora previa tenta o link original primeiro, proxy de reserva.
      if (preview && (d.original_url || d.url)) {
        firstUrl = d.original_url || d.url;
        fallbackUrl = [d.proxy_url, d.url].find(u => u && u !== firstUrl) || null;
      }
      // Extensao do Chrome instalada: busca a fonte ORIGINAL direto
      // do PC primeiro (HTTP e HTTPS sem CORS, igual ao APK); o
      // proxy continua de reserva se a extensao nao conseguir.
      // .ts puro vira a variante .m3u8 (o Chrome nao toca .ts solto).
      const extOriginal = extensionPlayer() && d.type !== "file"
        ? (d.original_url || d.url || "") : "";
      const extensionUrl = extOriginal
        ? extOriginal.replace(/\.ts($|\?)/i, ".m3u8$1") : "";
      let fallbackQueue = preview
        ? [...new Set([d.proxy_url, d.url].filter(u => u && u !== firstUrl))]
        : fallbackUrl ? [fallbackUrl] : [];
      if (extensionUrl) {
        // Fila automatica: extensao (PC) -> proxy assinado -> direto
        // HTTPS no navegador. O cliente nao escolhe rota nenhuma.
        fallbackQueue = [d.proxy_url, /^https:/i.test(extensionUrl)
          ? extensionUrl : null].filter((u, i, a) =>
            u && a.indexOf(u) === i);
        firstUrl = extensionUrl;
      }
      if (!isCurrent()) return null;
      await attachPlayer(video, firstUrl, d.type, fallbackQueue, {
        live: item?.kind === "channel", maxHeight,
        useExtension: !!extensionUrl, extensionUrl,
        headers: d.headers || {},
        // Com reserva esperando, não fica preso numa fonte morta, mas o
        // prazo tem que caber a entrega do proxy (playlist até 12s no
        // servidor + primeiro fragmento): teto curto = fonte viva
        // declarada morta ("transmissão indisponível" com canal no ar).
        timeoutMs: item?.kind === "channel"
          ? (sources.length > 1 ? 9000 : 12000)
          : (sources.length > 1 ? 20000 : 30000),
        onRoute: (route) => saveRoutePref(src.id, route),
        onFatal: () => { if (isCurrent()) onSwitch?.(src.id); },
      });
      if (!isCurrent()) return null;
      saveSourcePref(item, src.id);
      return { index: idx, total: sources.length, source: src, name: d.name };
    } catch (e) { lastErr = e; deliveryCache.delete(String(src.id));
      if (e?.cancelled || !isCurrent()) return null; }
   }
   throw lastErr || new Error("sem_fonte");
  };
  const extensionAtStart = !!extensionPlayer();
  if (!extensionAtStart) await waitForExtension();
  if (!isCurrent()) return null;
  try { return await attemptPass(order); }
  catch (firstErr) {
    if (firstErr?.cancelled || !isCurrent()) return null;
    // A ponte apareceu no meio da falha (instalou/ativou agora): o
    // site refaz a tentativa sozinho ja pela extensao, sem F5 nem
    // clique em "Tentar de novo".
    const appeared = !extensionAtStart && !extensionPlayer()
      ? await waitForExtension(700, true) : !!extensionPlayer();
    if (!isCurrent()) return null;
    if (appeared && !extensionAtStart) {
      order.forEach((idx) =>
        deliveryCache.delete(String(sources[idx].id)));
      return attemptPass(order);
    }
    // Canal que morreu na rede/proxy: uma segunda passada automatica
    // com entrega/proxy novos (token/sessao queimados nao condenam o
    // canal na primeira). Vale tambem p/ 2 fontes (History 30/12
    // 23:10: as 2 falharam no PC e no cel tocava): a pausa curta
    // deixa o provedor de conexao unica liberar a sessao anterior
    // (proxy/celular) antes de tentar de novo. Fonte morta de
    // verdade continua falhando -- so nao mostra erro antes disso.
    const kind = firstErr?.diagnosis?.kind || "";
    // Multi-fonte so repete em bloqueio rapido (403/502/sessao): se
    // foi timeout nas duas, repetir so dobrava a espera do cliente.
    const fastBlock = (firstErr?.attempts || []).some((a) =>
      a.kind === "autenticacao" || /\b(401|403|429|502)\b/
        .test(a.error + " " + a.detail));
    if (item?.kind === "channel" &&
        (order.length === 1 || fastBlock) &&
        ["rede", "autenticacao", "manifesto", "segmento"].includes(kind)) {
      order.forEach((idx) =>
        deliveryCache.delete(String(sources[idx].id)));
      await new Promise((r) => setTimeout(r, 1500));
      if (!isCurrent()) return null;
      return attemptPass(order);
    }
    throw firstErr;
  }
}
function bindCatalog(root = document) {
  root.querySelectorAll("[data-locked]").forEach(b => b.onclick = () => {
    toast("Canal exclusivo para assinantes. Assine para liberar.");
    location.hash = "#/planos"; });
  root.querySelectorAll("[data-cat-id]").forEach(b => b.onclick = () => playItem(b.dataset.catId));
}
async function playItem(id) {
  const known = catalog.find((c) => String(c.id) === String(id));
  if (known?.adult && !adultToken)
    return openAdultPinModal(() => playItem(id));
  if (route() === "canais" && $("#channel-player")) return playChannelInline(id);
  location.hash = "#/cliente";
  setTimeout(async () => {
    const video = $("#player"); if (!video) return;
    try {
      const item = catalog.find((c) => String(c.id) === String(id)) || { id };
      const r = await playSources(video, item, {
        onSwitch: (failedId) => playSources(video, item,
          { startAfterId: failedId }).catch(() =>
          toast("Transmissão indisponível agora. Tente outro canal.")) });
      if (r?.name && $("#now-playing")) $("#now-playing").textContent = r.name;
      video.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch { toast("Não foi possível liberar este item. Confira sua assinatura."); }
  }, 350);
}
const epgLine = (i) => {
  const [now, next] = epgNowNext(i);
  if (!now) return "";
  const hm = (d) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `<small class="epg-line">Agora: <b>${esc(now.title)}</b> ${hm(now.starts_at)}–${hm(now.ends_at)}${next ? `<br>A seguir: ${esc(next.title)} às ${hm(next.starts_at)}` : ""}</small>`;
};
function channelCard(i) {
  const locked = channelLocked(i);
  return `<article class="channel-card">
    <div class="channel-logo">${i.logo_url
      ? `<img src="${esc(i.logo_url)}" alt="Logo ${esc(i.name)}" loading="lazy" decoding="async" onerror="this.remove()">`
      : `<span>${esc((i.name || "C")[0])}</span>`}
      ${locked ? '<span class="lock">🔒 Assinante</span>' : ""}</div>
    <b>${esc(i.name)}</b>
    <small class="muted">${esc(i.category)}${i.provider ? " · " + esc(i.provider) : ""}</small>
    ${epgLine(i)}
    <div class="channel-actions">
      ${locked
        ? `<button class="btn small" data-locked="1">🔒 Assinar para assistir</button>`
        : `<button class="btn small" data-cat-id="${esc(i.id)}">▶ Assistir</button>`}
      ${locked ? `<a class="outline small" href="#/teste">Teste grátis 1h</a>` : ""}
    </div></article>`;
}
/* ---------- TV ao vivo: guia de canais ao lado do player ----------
   Igual à referência dele (30/12): à esquerda a guia com busca de
   canais, guias/categorias e a lista numerada rolável; à direita o
   canal grande tocando, com nome/programação embaixo e controles.
   Canal pendente de autorização nunca entra aqui (ensureCatalog já
   filtra) e canal com cadeado só mostra a oferta — a transmissão só
   é entregue para assinante ativo/admin pela Edge Function. */
let tvGuide = null;
if (typeof window !== "undefined" && !window.__maxflixPreviewRouteHook) {
  window.__maxflixPreviewRouteHook = true;
  window.addEventListener("hashchange", () => {
    if (!/^#\/(tv|area-cliente)(\?|$)/.test(location.hash || "")) {
      document.body.classList.remove("tv-immersive", "native-tv");
      try { nativePlayer()?.stopPreview?.(); } catch {}
    }
  });
}
let pendingTvGuide = null;
const normTv = (s) => String(s || "").toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "");
const tvQuality = (name) => /4k|uhd|2160/i.test(name || "") ? "4K"
  : /fhd|1080/i.test(name || "") ? "FHD"
  : /\bhd\b|720/i.test(name || "") ? "HD"
  : /\bsd\b|480/i.test(name || "") ? "SD" : "";
const tvFavorites = () => {
  try { return new Set(JSON.parse(localStorage.getItem("maxflix_tv_favorites") || "[]")); }
  catch { return new Set(); }
};
const tvLogoHTML = (e, cls) => `<span class="${cls}"><span>${esc(((e.display_name || e.name) || "C")[0])}</span>${e.logo_url
  ? `<img src="${esc(cleanLogoUrl(e.logo_url))}" alt="Logo ${esc(e.display_name || e.name)}" loading="lazy" decoding="async" onerror="this.remove()">` : ""}</span>`;
// Area do Cliente (ordem dele 31/12 14:29): aba propria no topo,
  // antes da TV; os canais dela (Atualizacao de Conteudos, Jogos do
  // Dia etc.) saem da grade da TV e vivem so nesta aba.
  const isClientAreaChannel = (i) => /area do cliente/.test(
    `${i?.category || ""} ${i?.group_name || ""}`.toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
  function catalogSection(kind) {
    tvGuide = null;
    const clientArea = kind === "Área do Cliente";
    const isSub = activeSub() || isAdmin();
  return `<section class="page tv-page${clientArea ? " client-area-page" : ""}">
    <div class="tv-layout" id="tv-layout">
      <aside class="tv-guide" id="tv-guide" aria-label="${clientArea ? "Área do Cliente" : "Guia de canais"}">
        <button class="tv-guide-arrow tv-guide-close" id="tv-guide-close" type="button"
          aria-label="Fechar guia de canais" aria-controls="tv-guide" aria-expanded="true"
          title="Fechar guia">‹</button>
        <div class="tv-guide-head"><h2>${clientArea ? "Área do Cliente" : "TV"}</h2>
          <p class="tv-count" id="tv-count-wrap" role="status" aria-live="polite"><b id="tv-count"><span class="tv-sync"><span class="tv-spinner" aria-hidden="true"></span>Sincronizando canais…</span></b> <span id="tv-total"></span></p></div>
        <label class="tv-search"><span aria-hidden="true">⌕</span>
          <input id="cat-search" type="search" placeholder="Buscar canal..."
            aria-label="Buscar canal" autocomplete="off"></label>
        <select id="tv-list" aria-label="Lista de canais">
          <option value="Todos">Lista: Todas</option></select>
        <div class="chips tv-guides" id="cat-chips" aria-label="Guias de canais"></div>
        <p class="tv-guide-label" id="tv-guide-label">${clientArea ? "ÁREA DO CLIENTE" : "MINHAS LISTAS"}</p>
        <div class="tv-channel-list" id="cat-grid" role="listbox" aria-label="Canais">
          ${'<div class="tv-row-skeleton"></div>'.repeat(6)}</div>
        <p class="tv-load-note" id="tv-load-note" hidden></p>
        <p class="tv-keys">Enter assiste · ↑ ↓ navega · S favorita · G busca · L esconde a lista</p>
      </aside>
      <main class="tv-stage" id="channel-player">
        <button class="tv-guide-arrow tv-guide-open" id="tv-guide-open" type="button"
          aria-label="Abrir guia de canais" aria-controls="tv-guide" aria-expanded="false"
          title="Abrir guia" hidden>›</button>
        <div class="player-wrap tv-player-wrap" id="tv-player-wrap">
          <video controlsList="nodownload" oncontextmenu="return false" id="channel-video" playsinline preload="metadata"></video>
          <div class="player-top"><span class="live-tag">AO VIVO</span>
            <span id="channel-now">Escolha um canal</span>
            <span class="quality" id="tv-quality">${isSub ? "Sua lista" : "Grade de canais"}</span></div>
          <div class="demo-count" id="tv-demo-count" hidden></div>
          <div class="tv-state" id="tv-state"></div>
          <div class="tv-info" id="tv-info" hidden>
            <span id="tv-info-logo"></span>
            <div><b id="tv-info-title"></b><p id="channel-epg"></p></div>
          </div>
        </div>
        <div class="tv-controls" id="tv-controls" aria-label="Controles do canal">
          <button id="tv-back" aria-label="Voltar para a guia de canais" title="Voltar para a guia de canais">← Voltar</button>
          <button id="tv-prev" aria-label="Canal anterior" title="Canal anterior">⏮</button>
          <button id="tv-play" aria-label="Assistir ou pausar" title="Assistir / pausar">▶</button>
          <button id="tv-next" aria-label="Próximo canal" title="Próximo canal">⏭</button>
          <button id="tv-toggle-guide" aria-label="Mostrar ou esconder a guia de canais">☰ Guia</button>
          <button id="tv-fav" aria-label="Favoritar canal atual">☆ Favoritar</button>
          <label class="tv-vol" aria-label="Volume">🔊
            <input type="range" id="tv-vol" min="0" max="100" value="80"></label>
          ${clientArea ? "" : '<button id="tv-full" aria-label="Tela cheia" style="margin-left:auto">⛶ Tela cheia</button>'}
        </div>
        <p class="fine tv-note">${isSub
          ? "Sua lista autorizada, liberada pela sua assinatura. Escolha um canal na guia ao lado e assista aqui mesmo."
          : "Veja a grade com logos, categorias e programação. Canais com cadeado são exclusivos para assinantes; o teste grátis é de 1 hora."}
          A transmissão só é liberada para assinante ativo após pagamento confirmado, permissão individual ou canal grátis.</p>
      </main>
    </div>
  </section>`;
}
// Volta do player nativo: se ele escolheu outro canal na aba esquerda,
// toca esse canal (a entrega da fonte e pedida de novo ao servidor).
window.MaxFlixNativeProgress = (r) => {
  if (currentNativeWatch && r?.position_ms > 0)
    saveWatchProgress(currentNativeWatch, r.position_ms / 1000,
      (r.duration_ms || 0) / 1000);
};
async function handleNativeSlate(pending) {
  // A fonte que tocou era propaganda de segundos e acabou sozinha:
  // descarta ela (e as anteriores, que falharam antes dela) e reabre
  // o player na proxima fonte valida, sem o cliente tocar em nada.
  pending.retries++;
  let remaining = pending.candidates.slice(1);
  if (pending.moreStreams) {
    try {
      const extra = await Promise.resolve(pending.moreStreams);
      const seen = new Set(pending.candidates.map(c => c.url));
      const fresh = streamCandidates(extra || [], pending.langOpts)
        .filter(c => detectStreamFormat(c.url, c.type) !== "embed"
          && !seen.has(c.url));
      if (fresh.length)
        remaining = streamCandidates([...remaining, ...fresh],
          pending.langOpts)
          .filter(c => detectStreamFormat(c.url, c.type) !== "embed");
    } catch {}
    pending.moreStreams = null;
  }
  const box = pending.box;
  if (!remaining.length || pending.retries > 8) {
    pendingNativePlay = null;
    // Todas as fontes eram propaganda: titulo sai do catalogo
    // neste aparelho (dono 31/12 18:55), igual a deteccao do web.
    if (!remaining.length)
      markSlateHiddenTitle({ ...pending.meta,
        id: pending.meta?.id || pending.watch?.metaId,
        name: pending.meta?.name || pending.meta?.title
          || pending.watch?.title }, !!pending.adult);
    if (box?.isConnected) {
      box.innerHTML = `<div class="panel"><h3>Só veio propaganda 😕</h3>
        <p class="muted">As fontes deste título tocaram só a tela premium de poucos segundos, então pulamos todas e não fechamos o filme. Removemos este título do catálogo por enquanto — escolha outro título.</p></div>`;
      const cine = box.closest("#addon-player");
      if (cine) cine.hidden = false;
    }
    return;
  }
  pending.candidates = remaining;
  if (box?.isConnected)
    box.innerHTML = "<p class='muted'>Aquela fonte era propaganda. Abrindo a próxima fonte…</p>";
  nativePlayer()?.play(JSON.stringify(buildAddonNativePayload(
    remaining, pending.meta, pending.episode, pending.watch)));
}
window.MaxFlixNativeResult = (r) => {
  if (r?.channel_id) pendingNativePlay = null;
  else if (pendingNativePlay) {
    const dur = (r?.duration_ms || 0) / 1000;
    const pos = (r?.position_ms || 0) / 1000;
    if (isSlateDuration(dur, pendingNativePlay.meta,
          pendingNativePlay.episode, pendingNativePlay.adult)
        && pos >= dur - 2.5) {
      handleNativeSlate(pendingNativePlay);
      return; // nao fecha a ficha nem marca assistido
    }
    pendingNativePlay = null;
  }
  if (currentNativeWatch && r?.position_ms > 0)
    saveWatchProgress(currentNativeWatch, r.position_ms / 1000,
      (r.duration_ms || 0) / 1000);
  if (route() === "area-cliente")
    window.__maxflixClientNativeReturned = true;
  // Voltou da tela cheia pra guia: a telinha retoma o canal atual
  // pelo mesmo caminho nativo, sem ficar parada/preta. E a guia
  // inicial de canais aparece de verdade (dono 01/01 00:01: voltar
  // do canal aberto tem que cair na lista, nao no imersivo sem guia).
  if (["tv", "canais", "favoritos"].includes(route())) {
    // Um passo so: guia visivel, fora do imersivo, foco no canal.
    tvGuide?.backToGuide?.();
    // So retoma a previa se continuar na TV: clicou em Inicio no
    // player, a previa nao pode renascer por cima do Inicio.
    setTimeout(() => {
      if (["tv", "canais", "favoritos"].includes(route()))
        tvGuide?.resumePreview?.();
    }, 350);
  }
  if (r?.channel_id) { playChannelInline(r.channel_id); return; }
  // Voltou do player nativo (filme/serie/TV): fecha a caixa preta
  // "Tocando no player do app" e retorna limpo para a ficha, sem
  // residuo por cima do site (relato dele 31/12 00:44).
  const cine = document.querySelector("#addon-player");
  if (cine) {
    cine.querySelectorAll("video").forEach(v => {
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch {}
    });
    const body = cine.querySelector("#addon-player-body");
    if (body) body.innerHTML = "";
    cine.hidden = true;
  }
};
async function playChannelInline(id) {
  if (tvGuide && $("#channel-video")) return tvGuide.playCatalog(id);
  location.hash = "#/canais";
  // Guia ainda carregando (ex.: veio da aba Jogos): tenta ate os
  // canais entrarem, sem o cliente ter que tocar de novo.
  let tries = 0;
  const go = () => {
    if (!["canais", "tv"].includes(route())) return;
    if (tvGuide?.hasCatalog?.(id)) return tvGuide.playCatalog(id);
    if (++tries < 14) setTimeout(go, 700);
    else tvGuide?.playCatalog(id);
  };
  setTimeout(go, 500);
}
function mountCatalog(kind) {
  const clientArea = kind === "Área do Cliente";
  if (clientArea) window.__maxflixClientNativeReturned = false;
  const grid = $("#cat-grid"), video = $("#channel-video");
  if (!grid || !video) return;
  const setGuideHidden = (hidden) => {
    $("#tv-layout")?.classList.toggle("guide-hidden", hidden);
    const open = $("#tv-guide-open"), close = $("#tv-guide-close");
    if (open) { open.hidden = !hidden; open.setAttribute("aria-expanded", String(!hidden)); }
    if (close) close.setAttribute("aria-expanded", String(!hidden));
    // Fechar pela setinha nao recalculava o recorte da janela nativa:
    // ficava o buraco da guia revelando o erro velho cortado na
    // esquerda (prova dele 31/12 22:38). Recalcula sempre, e com a
    // previa nativa tocando nenhum estado de erro fica na tela.
    if (hidden && nativePreviewUid) {
      const st = $("#tv-state"); if (st) { st.innerHTML = ""; st.hidden = true; }
    }
    requestAnimationFrame(() => syncNativePreviewRect());
    setTimeout(() => syncNativePreviewRect(), 80);
    sendNativeGuideState();
  };
  const toggleGuide = () => {
    setGuideHidden(!$("#tv-layout")?.classList.contains("guide-hidden"));
    requestAnimationFrame(syncNativePreviewRect);
  };
  const favorites = tvFavorites();
  // Dono 31/12 16:34: demonstrativo fora da guia de vez, inclusive
  // enquanto sincroniza e na tela inicial (TV). Sem demonstracao
  // de 60s: so o teste gratis de 1 hora, na pagina do teste.
  let entries = [];
  let catalogItems = [], loadFailed = false, loaded = false;
  let guide = clientArea ? "Todos" : (pendingTvGuide || "Todos"),
    query = normTv(pendingSearch);
  pendingTvGuide = null;
  let filtered = [], current = null, seq = 0, demoStartedFor = -1, currentSourceId = null;
  // Area do Cliente (dono 31/12 14:41): player inicia sozinho ao
  // entrar, fica alternando entre os canais dela sem ele escolher,
  // com musica baixinha de fundo. Escolha manual para a alternancia.
  let clientAuto = clientArea, clientTimer = null, clientMusic = null;
  let shownLimit = 200; // guia desenha 200 por vez (antes 800 de uma vez)
  if (pendingSearch) { $("#cat-search").value = pendingSearch; pendingSearch = ""; }

  const ADULT_GUIDE = "🔞 Adultos";
  const visibleEntries = () => entries.filter((e) =>
    (clientArea ? isClientAreaChannel(e) : !isClientAreaChannel(e)) &&
    (adultToken || !e.adult) && channelKidsOk(e));
  // Guias em destaque (dono 01/01 00:29): Esportes e Infantil logo
  // depois de Todos/Favoritos; resto por quantidade de canais.
  const guides = () => {
    if (clientArea) return ["Todos", "Favoritos"];
    const counts = new Map();
    for (const e of visibleEntries())
      if (e.category) counts.set(e.category, (counts.get(e.category) || 0) + 1);
    const prio = ["Esportes", "Infantil"];
    const cats = [...counts.keys()].sort((a, b) =>
      (prio.indexOf(a) === -1 ? 99 : prio.indexOf(a)) -
      (prio.indexOf(b) === -1 ? 99 : prio.indexOf(b)) ||
      counts.get(b) - counts.get(a) || a.localeCompare(b, "pt-BR"));
    return ["Todos", "Favoritos", ...cats,
      ...(!kidsActive() && entries.some((e) => e.adult) ? [ADULT_GUIDE] : [])];
  };
  const entryOf = (uid) => entries.find((e) => e.uid === uid);
  const isFav = (e) => favorites.has(e.uid);
  // Guia/HUD NATIVAS no desktop (dono 01/01 11:58: guia nao e da
  // WebView2, e desenhada pelo app sobre o mpv, igual a arquitetura
  // de referencia). O site so manda o estado (canais ja filtrados,
  // busca, categoria, favoritos) e recebe as acoes; quem desenha
  // transparente sobre o video e o app. App antigo sem a ponte
  // segue com a guia web de antes.
  const nativeGuideBridge = () => {
    const b = nativePlayer();
    return b && typeof b.nativeGuideState === "function" ? b : null;
  };
  function sendNativeGuideState() {
    const b = nativeGuideBridge();
    if (!b || clientArea) return;
    const layout = $("#tv-layout");
    const immersive = nativeDesktopTv() ||
      !!layout?.classList.contains("tv-immersive");
    document.body.classList.toggle("native-guide", immersive);
    try {
      b.nativeGuideState(JSON.stringify({
        immersive,
        guideHidden: !!layout?.classList.contains("guide-hidden"),
        guide, guides: guides(), query: $("#cat-search")?.value || "",
        count: filtered.length,
        currentUid: current?.uid || "",
        favCurrent: current ? isFav(current) : false,
        volume: Number($("#tv-vol")?.value || 80),
        entries: filtered.slice(0, 800).map((e) => ({
          uid: e.uid, number: e.number || 0,
          name: e.display_name || e.name,
          logo: cleanLogoUrl(e.logo_url) || "",
          sub: rowSub(e), fav: isFav(e),
          current: current?.uid === e.uid,
        })),
      }));
    } catch {}
  }
  window.__maxflixNativeGuideAction = (json) => {
    let a; try { a = JSON.parse(json); } catch { return; }
    if (!grid.isConnected) return;
    if (a.kind === "select") { const e = entryOf(a.uid);
      if (e) { clientAuto = false; stopClientRotate(); select(e, true); } }
    else if (a.kind === "fav") toggleFav(entryOf(a.uid));
    else if (a.kind === "favCurrent") toggleFav(current);
    else if (a.kind === "guide") { guide = a.value; shownLimit = 200;
      drawGuides(); draw(); maybeSelectFirst(); }
    else if (a.kind === "search") { query = normTv(a.value || "");
      const inp = $("#cat-search"); if (inp) inp.value = a.value || "";
      shownLimit = 200; draw(); }
    else if (a.kind === "home" || (a.kind === "back" && nativeDesktopTv())) {
      stopNativePreview();
      document.body.classList.remove("tv-immersive", "native-tv");
      location.hash = "#/inicio";
    }
    else if (a.kind === "back") backToGuide();
    else if (a.kind === "prev") step(-1);
    else if (a.kind === "next") step(1);
    else if (a.kind === "pause") $("#tv-play")?.click();
    else if (a.kind === "guideToggle") toggleGuide();
    else if (a.kind === "fullscreen") { if (current) goFullscreen(current); }
    else if (a.kind === "volume") { const v = $("#tv-vol");
      if (v) { v.value = a.value; v.dispatchEvent(new Event("input")); } }
  };

  // Antes da grade chegar a guia so tem os 2 demos: no lugar do
  // numero "2" (que parecia o total) entra circulo girando +
  // "Sincronizando canais..." ate a quantidade real (2222+) chegar.
  function setTvCount(countText, totalText) {
    const c = $("#tv-count"), t = $("#tv-total");
    if (!c || !t) return;
    if (!loaded) {
      if (!c.querySelector(".tv-sync"))
        c.innerHTML = '<span class="tv-sync"><span class="tv-spinner" aria-hidden="true"></span>Sincronizando canais…</span>';
      t.textContent = "";
      return;
    }
    c.textContent = countText;
    t.textContent = totalText;
  }
  function drawGuides() {
    const list = guides();
    if (!list.includes(guide)) guide = "Todos";
    $("#cat-chips").innerHTML = list.map((g) =>
      `<button class="chip ${g === guide ? "on" : ""}" data-tv-guide="${esc(g)}">${esc(g)}</button>`).join("");
    $("#tv-list").innerHTML = list.map((g) =>
      `<option value="${esc(g)}" ${g === guide ? "selected" : ""}>Lista: ${g === "Todos" ? "Todas" : esc(g)}</option>`).join("");
    $("#tv-guide-label").textContent =
      guide === ADULT_GUIDE ? "🔞 ADULTOS +18 — COM SENHA"
      : guide === "Favoritos" ? "MEUS FAVORITOS"
      : guide === "Todos" ? (clientArea ? "ÁREA DO CLIENTE" : "MINHAS LISTAS")
      : guide.toUpperCase();
    document.querySelectorAll("[data-tv-guide]").forEach((ch) =>
      ch.onclick = () => { guide = ch.dataset.tvGuide; shownLimit = 200;
        drawGuides(); draw(); maybeSelectFirst(); });
  }
  function rowSub(e) {
    const now = epgNowNext(e)[0];
    if (now) return "Agora: " + now.title;
    if (channelLocked(e)) return "🔒 Assinante";
    return e.category +
      ((e.source_count || 1) > 1 ? ` · ${e.source_count} fontes` : "");
  }
  function draw() {
    const base = visibleEntries();
    if (guide === ADULT_GUIDE && !adultToken) {
      filtered = [];
      setTvCount("🔒", "");
      grid.innerHTML = `<div class="tv-empty"><b>🔞 Canais adultos bloqueados</b>
        <p>Estes canais só aparecem depois de digitar sua senha (PIN de
        4 dígitos). Sem a senha, eles não aparecem na lista nem na busca.</p>
        <p><button class="btn" data-adult-unlock>🔒 Desbloquear com senha</button></p></div>`;
      grid.querySelector("[data-adult-unlock]").onclick = () =>
        openAdultPinModal(() => { drawGuides(); draw(); });
      return;
    }
    base.forEach((e, i) => { e.number = i + 1;
      // Texto de busca pronto 1x (normalize+regex por canal a cada
      // tecla/clique era o que travava a guia com centenas de canais).
      if (!e._search) e._search = normTv(
        `${e.display_name || ""} ${e.name} ${e.category} ${e.group_name || ""} ${e.provider || ""}`); });
    filtered = base.filter((e) =>
      (guide === "Todos" ? !e.adult
        : guide === ADULT_GUIDE ? e.adult
        : guide === "Favoritos" ? isFav(e)
        : e.category === guide) &&
      (!query || e._search.includes(query) || String(e.number) === query));
    setTvCount(filtered.length,
      filtered.length === base.length ? "" : "/ " + base.length);
    const shown = filtered.slice(0, shownLimit);
    grid.innerHTML = shown.map((e) => `
      <div class="tv-row ${current?.uid === e.uid ? "on" : ""}" data-tv-row="${esc(e.uid)}">
        <button class="tv-row-main" data-tv-uid="${esc(e.uid)}" role="option"
          aria-selected="${current?.uid === e.uid}" title="${esc(e.display_name || e.name)}">
          <span class="tv-num">${e.number}</span>
          ${tvLogoHTML(e, "tv-row-logo")}
          <span class="tv-row-text"><b>${esc(e.display_name || e.name)}</b><small>${esc(rowSub(e))}</small></span>
        </button>
        <button class="tv-fav ${isFav(e) ? "on" : ""}" data-tv-fav="${esc(e.uid)}"
          aria-label="${isFav(e) ? "Desfavoritar" : "Favoritar"} ${esc(e.display_name || e.name)}"
          title="Favoritar (S)">${isFav(e) ? "★" : "☆"}</button>
      </div>`).join("")
      + (filtered.length > shown.length
        ? `<p class="tv-more">Mostrando ${shown.length} de ${filtered.length} — refine a busca${shown.length < 600 ? ` ou
           <button class="text-btn" data-tv-more>mostrar mais</button>` : " ou escolha uma categoria"}</p>` : "")
      || `<div class="tv-empty"><b>${!loaded ? "Carregando canais…"
          : guide === "Favoritos" ? "Nenhum favorito ainda"
          : "Nenhum canal encontrado"}</b>
          <p>${guide === "Favoritos"
            ? "Toque na ☆ de um canal para ele ficar aqui."
            : "Tente outro nome, número ou guia ao lado."}</p></div>`;
    grid.querySelectorAll("[data-tv-uid]").forEach((b) => {
      b.onclick = () => { clientAuto = false; stopClientRotate();
        select(entryOf(b.dataset.tvUid), true); };
      b.onpointerenter = b.onfocus = () =>
        prefetchChannel(entryOf(b.dataset.tvUid));
    });
    grid.querySelectorAll("[data-tv-fav]").forEach((b) =>
      b.onclick = () => toggleFav(entryOf(b.dataset.tvFav)));
    if (guide === ADULT_GUIDE && adultToken)
      grid.insertAdjacentHTML("afterbegin",
        `<p class="tv-more">🔞 Desbloqueado nesta sessão ·
         <button class="text-btn" data-adult-lock>Bloquear agora</button></p>`);
    const lockBtn = grid.querySelector("[data-adult-lock]");
    if (lockBtn) lockBtn.onclick = () => { lockAdult(true); drawGuides(); draw(); };
    const more = grid.querySelector("[data-tv-more]");
    // Teto de linhas no DOM (600): "mostrar mais" sem fim montava os
    // 2222 canais com logo decodificado e derrubava a pagina (OOM).
    if (more) more.onclick = () => {
      shownLimit = Math.min(shownLimit + 200, 600); draw(); };
    sendNativeGuideState();
  }
  function toggleFav(e) {
    if (!e) return;
    isFav(e) ? favorites.delete(e.uid) : favorites.add(e.uid);
    safeSetLocal("maxflix_tv_favorites", JSON.stringify([...favorites]));
    toast(isFav(e) ? `★ ${e.display_name || e.name} nos favoritos` : `${e.display_name || e.name} saiu dos favoritos`);
    if (guide === "Favoritos") draw();
    else { const b = grid.querySelector(`[data-tv-fav="${CSS.escape(e.uid)}"]`);
      if (b) { b.textContent = isFav(e) ? "★" : "☆";
        b.classList.toggle("on", isFav(e)); } }
    updateFavBtn();
    sendNativeGuideState();
  }
  function updateSourceBtn(e, idx, total) {
    const b = $("#tv-source"); if (!b) return;
    const n = total || e?.source_count || 1;
    b.hidden = !e || e.demo || n < 2;
    if (!b.hidden) b.textContent = `⇄ Fonte ${(idx ?? 0) + 1}/${n}`;
  }
  function updateFavBtn() {
    const b = $("#tv-fav"); if (!b || !current) return;
    b.textContent = isFav(current) ? "★ Favorito" : "☆ Favoritar";
    b.classList.toggle("on", isFav(current));
  }
  function showState(html) {
    const s = $("#tv-state"); if (!s) return;
    s.innerHTML = html || ""; s.hidden = !html;
    const info = $("#tv-info"); if (info) info.hidden = !!html || !current;
    const play = s.querySelector("[data-tv-play]");
    if (play) play.onclick = () => current && goFullscreen(current);
  }
  function updateInfo(e) {
    $("#channel-now").textContent = e.display_name || e.name;
    $("#tv-quality").textContent = clientArea ? "720p"
      : tvQuality(e.name) || e.category || "Ao vivo";
    $("#tv-info").hidden = false;
    $("#tv-info-logo").innerHTML = tvLogoHTML(e, "tv-info-logo");
    $("#tv-info-title").innerHTML =
      `<span class="tv-info-num">${e.number}</span> ${esc(e.display_name || e.name)}`;
    $("#channel-epg").innerHTML =
      epgLine(e) || esc(e.group_name || e.category || "Sem programação publicada");
    updateFavBtn();
  }
  function stopPlayback() {
    stopNativePreview();
    destroyEmbedPlayer(); // trocar de canal mata o iframe anterior
    stopDemo(); demoStartedFor = -1;
    $("#tv-demo-count").hidden = true;
    destroyUniversalEngine();
    video._maxflixAttachAbort?.abort(); // listeners da fonte anterior morrem
    video.pause(); video.removeAttribute("src"); video.load();
    $("#tv-play").textContent = "▶";
  }
  function idleState(e) {
    if (channelLocked(e))
      return `<div class="tv-locked"><div class="lock-big">🔒</div>
        <h3>${esc(e.display_name || e.name)}</h3>
        <p class="muted">Canal exclusivo para assinantes. Assine e ele libera sozinho, sem mandar nada.</p>
        <p><a class="btn" href="#/planos">🔒 Assinar para assistir</a>
        <a class="outline" href="#/teste">Teste grátis 1h</a></p></div>`;
    return `<div><h3>${esc(e.display_name || e.name)}</h3>
      <p class="muted">${esc(e.category || "Canal ao vivo")}</p>
      <button class="btn" data-tv-play="1">▶ Assistir</button></div>`;
  }
  // Previa tocando na guia (dono 31/12 21:30): canal selecionado ja
  // toca na telinha da direita enquanto navega na lista; Assistir ou
  // clicar na previa abre tela cheia (player nativo no app). No
  // celular em pe (sem previa) o toque continua abrindo o nativo.
  let previewTimer = null;
  // Modal (PIN +18 etc.) aberto: a previa NATIVA e uma superficie
  // separada (mpv no desktop, SurfaceView no APK) que fica POR CIMA
  // da WebView -- z-index nenhum do dialog passa dela (print dele
  // 01/01 04:19, PIN atras do video). Entao modal aberto PARA a
  // previa nativa (e pausa a web) e fechar retoma o canal atual.
  let previewSuspendedByModal = false, webPreviewWasPlaying = false;
  // Previa nativa embutida (desktop/APK novos): MESMO payload, MESMO
  // link original direto e MESMO player da tela cheia, so que na
  // telinha (dono 31/12 22:04: "faz o link da mesma que abre a tela
  // cheia"; 22:06: tocar igual, inclusive a tela branca de
  // carregamento com a logo). App antigo sem a ponte segue na previa
  // web, agora tambem com o link original primeiro.
  let nativePreviewUid = null, nativePreviewFailedUid = null;
  const nativePreviewBridge = () => {
    const b = nativePlayer();
    return b && typeof b.preview === "function" ? b : null;
  };
  const previewRect = () => {
    if (nativeDesktopTv() && !clientArea)
      return { x: 0, y: 0, w: innerWidth, h: innerHeight,
        dpr: window.devicePixelRatio || 1, clips: [] };
    const r = video.getBoundingClientRect();
    const clipOf = (el) => {
      if (!el) return null;
      const c = el.getBoundingClientRect();
      return c.width && c.height
        ? { x: c.x, y: c.y, w: c.width, h: c.height } : null;
    };
    const layout = $("#tv-layout");
    const nativeGuide = typeof nativePlayer()?.nativeGuideState === "function";
    const clips = layout?.classList.contains("tv-immersive")
      ? (nativeGuide
          ? [clipOf(document.querySelector(".top"))].filter(Boolean)
          : [clipOf(document.querySelector(".top")),
             layout.classList.contains("guide-hidden")
               ? clipOf($("#tv-guide-open")) : clipOf($("#tv-guide")),
             clipOf(document.querySelector(".tv-controls"))].filter(Boolean))
      : [];
    return { x: r.x, y: r.y, w: r.width, h: r.height,
      dpr: window.devicePixelRatio || 1, clips };
  };
  function stopNativePreview() {
    if (!nativePreviewUid) return;
    nativePreviewUid = null;
    try { nativePreviewBridge()?.stopPreview?.(); } catch {}
  }
  function syncNativePreviewRect() {
    if (!nativePreviewUid) return;
    try { nativePreviewBridge()?.previewRect?.(
      JSON.stringify(previewRect())); } catch {}
  }
  window.addEventListener("resize", syncNativePreviewRect);
  window.addEventListener("scroll", syncNativePreviewRect, true);
  window.__maxflixPreviewExpand = () => current && goFullscreen(current);
  let nativePreviewAckTimer = null, nativeTvOpenedTimer = null;
  window.__maxflixPreviewPlaying = () => {
    clearTimeout(nativePreviewAckTimer); nativePreviewAckTimer = null;
  };
  // App confirmou que a tela nativa abriu (1.0.27+): so agora a
  // interface web some atras dela.
  window.__maxflixNativeTvOpened = () => {
    clearTimeout(nativeTvOpenedTimer); nativeTvOpenedTimer = null;
    if (!nativeDesktopTv() || clientArea) return;
    $("#tv-layout")?.classList.add("tv-immersive");
    document.body.classList.add("tv-immersive", "native-tv");
  };
  window.__maxflixPreviewFailed = () => {
    clearTimeout(nativePreviewAckTimer); nativePreviewAckTimer = null;
    clearTimeout(nativeTvOpenedTimer); nativeTvOpenedTimer = null;
    // Falhou: interface web volta inteira (guia/controles/menu),
    // nunca tela preta sem saida.
    document.body.classList.remove("tv-immersive", "native-tv", "native-guide");
    $("#tv-layout")?.classList.remove("tv-immersive");
    const uid = nativePreviewUid;
    nativePreviewUid = null;
    if (uid && current?.uid === uid) {
      nativePreviewFailedUid = uid;
      playEntry(current, { preview: true });
    }
  };
  function previewPlay(e) {
    if (document.querySelector("#modal")?.open) {
      previewSuspendedByModal = true; return; }
    // Previa nativa ja tocando este canal (voltou da tela cheia ou
    // fechou a guia): nao reinicia nem ressincroniza do zero
    // (video dele 01/01 12:53).
    if (nativePreviewUid === e.uid) {
      showState("");
      requestAnimationFrame(syncNativePreviewRect);
      return;
    }
    clearTimeout(previewTimer);
    if (channelLocked(e)) { showState(idleState(e)); return; }
    showState(loadingHTML(e));
    // Troca rapida na lista: so o ultimo canal abre fonte (nao
    // martela o servidor a cada clique/seta).
    previewTimer = setTimeout(() => {
      if (current?.uid === e.uid) playEntry(e, { preview: true });
    }, 300);
  }
  function goFullscreen(e) {
    if (!e) return;
    clearTimeout(previewTimer);
    if (channelLocked(e)) return playEntry(e);
    if (nativePlayer() && !clientArea) {
      // Previa nativa tocando este canal: tela cheia e o MESMO
      // player/link expandindo, sem reiniciar a transmissao.
      if (nativePreviewUid === e.uid &&
          typeof nativePlayer().expandPreview === "function") {
        nativePreviewUid = null;
        try { nativePlayer().expandPreview(); return; } catch {}
      }
      stopPlayback(); // previa para: sem audio duplicado no nativo
      playEntry(e);
      return;
    }
    if (video.paused && !hls && !activeEmbed) playEntry(e, { preview: true });
    else if (video.paused) video.play().catch(() => {});
    const w = $("#tv-player-wrap");
    if (!document.fullscreenElement) w?.requestFullscreen?.().catch?.(() => {});
  }
  function select(e, play, opts = {}) {
    if (!e) return;
    if (e.adult && !adultToken)
      return openAdultPinModal(() => select(e, play, opts));
    const changed = current?.uid !== e.uid;
    current = e; seq++;
    if (changed) { currentSourceId = null; updateSourceBtn(e); }
    if (changed) stopPlayback();
    updateInfo(e);
    // Só troca o destaque: redesenhar a guia inteira a cada clique
    // travava bem na hora de abrir o canal.
    let row = grid.querySelector(`[data-tv-row="${CSS.escape(e.uid)}"]`);
    if (!row && filtered.some((x) => x.uid === e.uid)) { draw();
      row = grid.querySelector(`[data-tv-row="${CSS.escape(e.uid)}"]`); }
    grid.querySelectorAll(".tv-row.on").forEach((r) => {
      r.classList.remove("on");
      r.querySelector("[data-tv-uid]")?.setAttribute("aria-selected", "false"); });
    if (row) { row.classList.add("on");
      row.querySelector("[data-tv-uid]")?.setAttribute("aria-selected", "true");
      row.scrollIntoView({ block: "nearest" }); }
    // TV imersiva (22:11): selecionar canal poe o video ao fundo
    // ocupando a tela, lista/menu por cima. Celular em pe fora.
    if (play && !clientArea &&
        !matchMedia("(orientation: portrait) and (max-width: 900px)").matches) {
      $("#tv-layout")?.classList.add("tv-immersive");
      document.body.classList.add("tv-immersive");
      requestAnimationFrame(syncNativePreviewRect);
      sendNativeGuideState();
    }
    if (play && opts.fullscreen) playEntry(e);
    else if (play && !nativeListOnly() && !clientArea) previewPlay(e);
    else if (play) playEntry(e);
    else if (changed) { showState(idleState(e));
      if (!channelLocked(e)) prefetchChannel(e); }
  }
  // Logo do canal no meio, brilhando, enquanto carrega (30/12 19:56).
  const loadingHTML = (e, extra = "") => `<div class="tv-loading">
    ${e.logo_url ? `<img class="tv-loading-logo" src="${esc(cleanLogoUrl(e.logo_url))}" alt=""
        onerror="this.outerHTML='<div class=&quot;tv-loading-logo tv-loading-letter&quot;>${esc(((e.display_name || e.name) || "C")[0])}</div>'">`
      : `<div class="tv-loading-logo tv-loading-letter">${esc(((e.display_name || e.name) || "C")[0])}</div>`}
    <b>${esc(e.display_name || e.name)}</b><p class="muted">Carregando transmissão…${esc(extra)}</p></div>`;
  async function playEntry(e, { startAfterId = null, wrap = false,
      preview = false, previewRetried = false } = {}) {
    if (!e) return;
    if (!preview) { // tela cheia: previa nao volta por cima depois
      clearTimeout(previewTimer); previewTimer = null;
      previewSuspendedByModal = false; webPreviewWasPlaying = false;
    }
    if (e.adult && !adultToken)
      return openAdultPinModal(() => playEntry(e, { startAfterId, wrap }));
    if (current?.uid !== e.uid) { select(e, false); }
    const mySeq = ++seq;
    updateInfo(e);
    if (channelLocked(e)) {
      stopPlayback();
      if (nativeListOnly()) {
        // Sem preview acima da lista, a oferta abre em modal.
        openModal(`<div class="convert"><div class="lock-big">🔒</div>
          <h2>${esc(e.display_name || e.name)}</h2>
          <p class="muted">Canal exclusivo para assinantes. Assine e ele
          libera sozinho, sem mandar nada.</p>
          <p><a class="btn pulse-btn" href="#/planos">🔒 Assinar para assistir</a>
          <a class="outline" href="#/teste">Teste grátis 1h</a></p></div>`);
      } else showState(idleState(e));
      toast("Canal exclusivo para assinantes."); return;
    }
    showState(loadingHTML(e));
    video.muted = $("#tv-vol").value == 0;
    video.volume = $("#tv-vol").value / 100;
    const previewBridge = preview && !clientArea &&
      nativePreviewFailedUid !== e.uid ? nativePreviewBridge() : null;
    if (previewBridge) {
      try {
        const sources = orderedSources(e.raw);
        let start = 0;
        if (startAfterId != null) {
          const i = sources.findIndex(x => String(x.id) === String(startAfterId));
          start = i >= 0 ? i + 1 : 0;
        }
        const order = [];
        for (let n = 0; n < sources.length; n++) {
          const idx = start + n;
          if (idx < sources.length) order.push(idx);
          else if (wrap) order.push(idx - sources.length);
        }
        if (!order.length) throw new Error("sem_fonte");
        const payload = await buildNativePayload(e.raw, sources, order);
        if (mySeq !== seq || current?.uid !== e.uid) return;
        payload.preview_rect = previewRect();
        payload.volume = Number($("#tv-vol").value || 80);
        nativePreviewUid = e.uid;
        previewBridge.preview(JSON.stringify(payload));
        // Desktop: se o app nao confirmar a tela nativa em 8s, a
        // guia web volta e a previa web assume -- sem preto eterno.
        if (nativeDesktopTv() && !clientArea) {
          clearTimeout(nativeTvOpenedTimer);
          nativeTvOpenedTimer = setTimeout(() => {
            if (nativePreviewUid === e.uid && current?.uid === e.uid)
              window.__maxflixPreviewFailed();
          }, 8000);
        }
        // Sem confirmacao de reproducao em 25s, nao fica branco
        // infinito: cai pra previa web (prova dele 22:31).
        clearTimeout(nativePreviewAckTimer);
        nativePreviewAckTimer = setTimeout(() => {
          if (nativePreviewUid === e.uid && current?.uid === e.uid)
            window.__maxflixPreviewFailed();
        }, 25000);
        currentSourceId = sources[order[0]].id;
        updateSourceBtn(e, order[0], sources.length);
        showState("");
        $("#tv-play").textContent = "⏸";
        return;
      } catch (err) {
        nativePreviewUid = null;
        if (/embed_only/.test(err?.message || "")) {
          nativePreviewFailedUid = e.uid; // so embed: previa web
        } else if (mySeq === seq) {
          showState(`<div><h3>Transmissão indisponível agora</h3>
            <p class="muted">Este canal não respondeu. Tente de novo ou escolha outro na guia ao lado.</p>
            <button class="btn" data-tv-play="1">Tentar de novo</button></div>`);
          return;
        } else return;
      }
    }
    try {

        // Fontes vinculadas: se uma não pegar (ou cair tocando), troca
        // sozinho para a próxima que funciona, sem fazer nada.
        const r = await playSources(video, clientArea
          ? { ...e.raw, max_height: 720 } : e.raw, {
          maxHeight: clientArea ? 720 : 0,
          inline: clientArea || preview, preview,
          startAfterId, wrap, isCurrent: () => mySeq === seq,
          onAttempt: (idx, total) => {
            if (mySeq !== seq) return; // canal anterior nao pinta a tela
            updateSourceBtn(e, idx, total);
            if (total > 1) showState(loadingHTML(e, ` fonte ${idx + 1}/${total}`));
          },
          onSwitch: (failedId) => {
            if (mySeq === seq) playEntry(e, { startAfterId: failedId, preview });
          },
        });
        if (mySeq !== seq || !r) return;
        currentSourceId = r.source.id;
        updateSourceBtn(e, r.index, r.total);
        if (r.name) $("#channel-now").textContent = r.name;
      if (mySeq !== seq) return;
      showState("");
      $("#tv-play").textContent = activeEmbed || !video.paused ? "⏸" : "▶";
    } catch (err) {
      if (mySeq !== seq) return;
      // Previa falhou mas o canal toca em tela cheia (21:46): a tela
      // cheia era a segunda tentativa, ja com a sessao do provedor
      // liberada. A previa faz essa segunda tentativa sozinha, uma
      // vez, antes de declarar indisponivel.
      if (preview && !previewRetried && !/adult_locked/.test(err?.message || "")) {
        showState(loadingHTML(e));
        await new Promise((r) => setTimeout(r, 1200));
        if (mySeq === seq && current?.uid === e.uid)
          return playEntry(e, { preview: true, previewRetried: true });
        return;
      }
      if (/adult_locked/.test(err?.message || "")) {
        lockAdult(true); deliveryCache.clear();
        return openAdultPinModal(() => playEntry(e));
      }
      showState(`<div><h3>Transmissão indisponível agora</h3>
        <p class="muted">${(e.source_count || 1) > 1
          ? `Nenhuma das ${e.source_count} fontes deste canal respondeu.`
          : "Este canal não respondeu."} Tente de novo ou escolha outro na guia ao lado.</p>
        <button class="btn" data-tv-play="1">Tentar de novo</button></div>`);
    }
  }
  function step(dir) {
    if (!filtered.length) return;
    const i = filtered.findIndex((e) => e.uid === current?.uid);
    const next = filtered[(i + dir + filtered.length) % filtered.length] || filtered[0];
    select(next, true);
  }

  // Musica baixinha da Area do Cliente: trilha ambiente gerada na
  // hora (acordes suaves via WebAudio), sem arquivo e sem direito
  // de terceiro. Volume bem baixo, so enquanto a aba esta aberta.
  function startClientMusic() {
    if (!clientArea || clientMusic) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC(), gain = ctx.createGain();
      gain.gain.value = 0.045; gain.connect(ctx.destination);
      const chords = [[220, 261.6, 329.6], [174.6, 220, 261.6],
        [196, 246.9, 293.7], [164.8, 220, 261.6]];
      let step = 0, nodes = [];
      const playChord = () => {
        nodes.forEach((n) => { try { n.stop(); } catch {} });
        nodes = chords[step++ % chords.length].map((f) => {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = "sine"; o.frequency.value = f;
          g.gain.setValueAtTime(0, ctx.currentTime);
          g.gain.linearRampToValueAtTime(0.33, ctx.currentTime + 1.2);
          g.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 4.4);
          o.connect(g); g.connect(gain); o.start();
          o.stop(ctx.currentTime + 4.5); return o;
        });
      };
      playChord();
      const timer = setInterval(() => {
        if (!grid.isConnected || route() !== "area-cliente") {
          stopClientMusic(); return; }
        playChord();
      }, 4000);
      clientMusic = { ctx, timer };
      const resume = () => ctx.resume?.().catch(() => {});
      resume();
      document.addEventListener("pointerdown", resume, { once: true });
      document.addEventListener("keydown", resume, { once: true });
    } catch { /* sem audio: segue sem musica */ }
  }
  function stopClientMusic() {
    if (!clientMusic) return;
    clearInterval(clientMusic.timer);
    clientMusic.ctx.close?.().catch(() => {});
    clientMusic = null;
  }
  function stopClientRotate() {
    if (clientTimer) { clearInterval(clientTimer); clientTimer = null; }
  }
  // Player ja inicia e alterna sozinho entre os canais da Area do
  // Cliente (Atualizacao de Conteudos, Jogos do Dia...), em 720p,
  // sem ele escolher. Para se ele escolher um canal na mao ou sair.
  function startClientAuto() {
    if (!clientArea || !clientAuto) return;
    const pool = visibleEntries().filter((e) => !e.adult &&
      e.availability !== "offline" && !channelLocked(e));
    if (!pool.length) return;
    startClientMusic();
    if (!pool.some((e) => e.uid === current?.uid))
      select(pool[0], true);
    else if (video.paused) playEntry(current);
    stopClientRotate();
    if (pool.length < 2) return;
    clientTimer = setInterval(() => {
      if (!grid.isConnected || route() !== "area-cliente" || !clientAuto) {
        stopClientRotate(); stopClientMusic(); return; }
      const list = visibleEntries().filter((e) => !e.adult &&
        e.availability !== "offline" && !channelLocked(e));
      if (list.length < 2) return;
      const i = list.findIndex((e) => e.uid === current?.uid);
      const next = list[(i + 1) % list.length];
      // Alterna dentro da propria pagina (sem tela cheia).
      select(next, true);
    }, 20000);
  }
  const maybeSelectFirst = () => {
    if (filtered.length && video.paused && !hls &&
        !filtered.some((e) => e.uid === current?.uid)) select(filtered[0], true);
  };
  $("#cat-search").oninput = debounce((ev) => {
    query = normTv(ev.target.value); shownLimit = 200; draw(); maybeSelectFirst(); });
  $("#tv-list").onchange = (ev) => { guide = ev.target.value; shownLimit = 200;
    drawGuides(); draw(); maybeSelectFirst(); };
  $("#tv-prev").onclick = () => step(-1);
  $("#tv-next").onclick = () => step(1);
  $("#tv-fav").onclick = () => toggleFav(current);
  // Sem botao de fonte na HUD (dono 31/12 23:01): fonte nao
  // aparece pro cliente e empurrava a tela cheia pra fora.
  $("#tv-toggle-guide").onclick = toggleGuide;
  $("#tv-guide-close").onclick = () => setGuideHidden(true);
  $("#tv-guide-open").onclick = () => setGuideHidden(false);
  $("#tv-play").onclick = () => {
    if (nativePreviewUid) {
      try { nativePreviewBridge()?.previewPauseToggle?.(); } catch {}
      const b = $("#tv-play");
      b.textContent = b.textContent === "⏸" ? "▶" : "⏸";
      return;
    }
    if (activeEmbed) return; // controles sao do player incorporado
    if (!video.src && !hls) return current && playEntry(current);
    video.paused ? video.play().catch(() => {}) : video.pause();
  };
  video.onclick = () => document.fullscreenElement
    ? $("#tv-play").click() : current && goFullscreen(current);
  video.onplay = () => { $("#tv-play").textContent = "⏸"; };
  video.onpause = () => { $("#tv-play").textContent = "▶"; };
  $("#tv-vol").oninput = (ev) => {
    video.volume = ev.target.value / 100; video.muted = ev.target.value == 0;
    if (nativePreviewUid) try {
      nativePreviewBridge()?.previewVolume?.(String(ev.target.value));
    } catch {} };
  const fullBtn = $("#tv-full");
  if (fullBtn) fullBtn.onclick = () => {
    const w = $("#tv-player-wrap");
    document.fullscreenElement ? document.exitFullscreen() : w.requestFullscreen?.();
  };
  document.addEventListener("fullscreenchange", () => {
    const b = $("#tv-full"); if (!b || !b.isConnected) return;
    b.textContent = document.fullscreenElement ? "⤢ Diminuir tela" : "⛶ Tela cheia";
  });
  grid.addEventListener("keydown", (ev) => {
    if (!["ArrowDown", "ArrowUp"].includes(ev.key)) return;
    const rows = [...grid.querySelectorAll("[data-tv-uid]")];
    const i = rows.indexOf(document.activeElement);
    if (i < 0) return;
    ev.preventDefault();
    const row = rows[(i + (ev.key === "ArrowDown" ? 1 : -1)
      + rows.length) % rows.length];
    row?.focus();
    // Setas trocam o canal selecionado e a previa acompanha tocando.
    const e = entryOf(row?.dataset.tvUid);
    if (e && e.uid !== current?.uid) { clientAuto = false;
      stopClientRotate(); select(e, true); }
  });
  // Voltar pra guia inicial de canais (dono 01/01 00:01: com o canal
  // aberto, o voltar nao retornava pra guia). Progressivo, sem sair
  // do app nem fechar o canal que esta tocando na previa:
  // guia escondida -> mostra a guia; imersivo -> sai do imersivo pra
  // guia normal; foco fora da lista -> foco no canal atual. Ja na
  // guia com foco no canal atual = false (ai o voltar segue normal).
  const backToGuide = () => {
    const layout = $("#tv-layout");
    if (!layout || !grid.isConnected) return false;
    const focusCurrent = () => {
      const row = (current && grid.querySelector(
        `[data-tv-row="${CSS.escape(current.uid)}"] [data-tv-uid]`))
        || grid.querySelector("[data-tv-uid]");
      row?.scrollIntoView({ block: "nearest" });
      row?.focus({ preventScroll: true });
      return row;
    };
    // Um voltar so resolve tudo de uma vez (dono 01/01 01:01:
    // clicava varias vezes): mostra a guia, sai do imersivo e foca
    // o canal atual no mesmo clique, sem passos progressivos.
    let changed = false;
    if (layout.classList.contains("guide-hidden")) {
      setGuideHidden(false);
      changed = true;
    }
    if (layout.classList.contains("tv-immersive") && !nativeDesktopTv()) {
      layout.classList.remove("tv-immersive");
      document.body.classList.remove("tv-immersive");
      setGuideHidden(false);
      changed = true;
    }
    focusCurrent();
    sendNativeGuideState();
    if (changed) {
      requestAnimationFrame(syncNativePreviewRect);
      setTimeout(syncNativePreviewRect, 80);
    }
    // Guia ja aberta e fora do imersivo: nao consome o voltar so
    // mudando o foco (dono 01/01 11:46, clicava varias vezes).
    // Retorna false e o voltar segue uma vez so (sair do app).
    return changed;
  };
  const backBtn = $("#tv-back");
  if (backBtn) backBtn.onclick = () => { backToGuide(); };
  tvGuide = {
    backToGuide,
    // Aba esquerda do player nativo: canais da guia/filtro atual
    // (janela de 400 em volta do que esta tocando), sem url nenhuma.
    nativeChannels: (id) => {
      // Grade INTEIRA, nao o filtro atual da guia: com o filtro em
      // Esportes o player so recebia Esportes e o filtro de categoria
      // dele so tinha Todas/Esportes (bug 31/12 13:02).
      const pool = entries.filter((e) => !e.demo && e.accessible &&
        (clientArea ? isClientAreaChannel(e) : !isClientAreaChannel(e)) &&
        (adultToken || !e.adult));
      const idx = pool.findIndex((e) => String(e.id) === String(id));
      if (idx < 0) return [];
      const start = Math.max(0, Math.min(idx - 200, pool.length - 400));
      const out = pool.slice(start, start + 400).map((e) => ({
        id: String(e.id), name: e.display_name || e.name || "Canal",
        number: e.number || 0, category: e.category || "",
        logo_url: cleanLogoUrl(e.logo_url), favorite: isFav(e),
        current: String(e.id) === String(id) }));
      out.total = pool.length;
      out.categories = [...new Set(pool.map((e) => e.category)
        .filter(Boolean))].sort();
      return out;
    },
    // Canais de uma categoria p/ o player completar a guia sem fechar.
    categoryChannels: (cat) => {
      const pool = entries.filter((e) => !e.demo && e.accessible &&
        (clientArea ? isClientAreaChannel(e) : !isClientAreaChannel(e)) &&
        (adultToken || !e.adult));
      const inCat = cat && cat !== "Todas"
        ? pool.filter((e) => e.category === cat) : pool;
      return { channels: inCat.slice(0, 400).map((e) => ({
          id: String(e.id), name: e.display_name || e.name || "Canal",
          number: e.number || 0, category: e.category || "",
          logo_url: cleanLogoUrl(e.logo_url), favorite: isFav(e),
          current: false })),
        categories: [...new Set(pool.map((e) => e.category)
          .filter(Boolean))].sort(),
        channels_total: pool.length };
    },
    resumePreview: () => {
      if (current && !channelLocked(current) && !nativeListOnly() &&
          ["tv", "canais", "favoritos"].includes(route()))
        previewPlay(current);
    },
    // Chamado ANTES do dialog abrir (openModal): tira a superficie
    // nativa da frente pra o PIN/modal aparecer por cima do video.
    suspendPreviewForModal: () => {
      if (nativePreviewUid || previewTimer) {
        clearTimeout(previewTimer); previewTimer = null;
        stopNativePreview();
        previewSuspendedByModal = true;
      }
      if (!video.paused) { webPreviewWasPlaying = true; video.pause(); }
    },
    // Dialog fechou: retoma a previa do canal que estava tocando.
    resumePreviewAfterModal: () => {
      if (document.querySelector("#modal")?.open) return;
      const wasNative = previewSuspendedByModal;
      const wasWeb = webPreviewWasPlaying;
      previewSuspendedByModal = false; webPreviewWasPlaying = false;
      if (!current || channelLocked(current) || clientArea) return;
      if (wasNative && !nativeListOnly()) previewPlay(current);
      else if (wasWeb && (video.src || hls))
        video.play().catch(() => {});
    },
    hasCatalog: (id) =>
      entries.some((x) => !x.demo && String(x.id) === String(id)),
    playCatalog: (id) => {
      const e = entries.find((x) => !x.demo && String(x.id) === String(id));
      if (e) select(e, true, { fullscreen: true });
      else toast("Canal ainda carregando na guia. Tente de novo em instantes.");
    },
    // Troca direta no player nativo: acha o canal e sincroniza a guia
    // atras do player (sem tocar no video web nem mostrar a guia).
    findChannelItem: (id) => {
      const e = entries.find((x) => !x.demo && String(x.id) === String(id));
      if (e?.adult && !adultToken) return null;
      return e ? { ...e.raw, kind: "channel", sources: e.sources,
        logo_url: e.logo_url, category: e.category, epg: e.epg,
        accessible: e.accessible } : null;
    },
    syncCurrent: (id) => {
      const e = entries.find((x) => !x.demo && String(x.id) === String(id));
      if (!e) return;
      current = e; seq++; currentSourceId = null;
      stopPlayback(); updateInfo(e); updateSourceBtn(e);
      grid.querySelectorAll(".tv-row.on").forEach((r) => {
        r.classList.remove("on");
        r.querySelector("[data-tv-uid]")?.setAttribute("aria-selected", "false"); });
      const row = grid.querySelector(`[data-tv-row="${CSS.escape(e.uid)}"]`);
      if (row) { row.classList.add("on");
        row.querySelector("[data-tv-uid]")?.setAttribute("aria-selected", "true"); }
      showState("");
    },
    key: (ev) => {
      if (!["tv", "canais", "favoritos", "area-cliente"].includes(route()) || !$("#tv-layout")) return;
      const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "");
      if (typing) return;
      const k = ev.key.toLowerCase();
      if (k === "l") toggleGuide();
      else if (k === "g") { setGuideHidden(false); $("#cat-search").focus(); }
      else if (k === "s") toggleFav(current);
    },
  };
  if (!window.__maxflixTvKeys) {
    window.__maxflixTvKeys = true;
    document.addEventListener("keydown", (ev) => tvGuide?.key(ev));
  }

  // v237 (tela preta 1.0.22-1.0.26): NAO esconder menu/guia/controles
  // ao entrar na TV. O site escondia tudo (native-tv) antes do
  // catalogo chegar e antes do app confirmar a tela nativa: qualquer
  // demora/falha na grade ou na entrega virava tela preta muda, sem
  // saida, em TODAS as versoes -- nao era overlay. Agora a guia web
  // fica visivel sincronizando/carregando e so some quando o app
  // confirma que a tela nativa abriu (__maxflixNativeTvOpened).
  drawGuides(); draw();
  // EPG vira com o relogio: a cada minuto a linha "Agora:" e o
  // preview passam pro programa seguinte sem recarregar a guia.
  const epgTimer = setInterval(() => {
    if (!grid.isConnected) { clearInterval(epgTimer); return; }
    if (!loaded) return;
    // Atualiza so o texto "Agora:" no lugar: redesenhar a guia
    // inteira a cada minuto recriava 200 linhas + logos e fazia a
    // memoria do renderizador subir sem parar (OOM 31/12 14:26).
    grid.querySelectorAll("[data-tv-uid]").forEach((b) => {
      const e = entryOf(b.dataset.tvUid);
      const small = b.querySelector(".tv-row-text small");
      if (!e || !small) return;
      const text = rowSub(e);
      if (small.textContent !== text) small.textContent = text;
    });
    if (current) updateInfo(current);
  }, 60000);
  if (filtered[0]) select(filtered[0], true);
  // Enquanto a grade não chega, a guia fica vazia sincronizando —
  // sem canal demonstrativo segurando a tela (dono 31/12 16:34).
  { const n = $("#tv-load-note");
    if (n && !channelCatalog?.length) { n.hidden = false;
      n.innerHTML = '<span class="tv-sync"><span class="tv-spinner" aria-hidden="true"></span>Sincronizando canais… a lista completa já aparece.</span>'; } }
  (async () => {
    try { catalogItems = await ensureChannels(); }
    catch { catalogItems = []; loadFailed = true; }
    if (!$("#cat-grid")) return; // trocou de guia enquanto carregava
    loaded = true;
    entries = catalogItems.map((i) => ({
      uid: "cat:" + i.id, demo: false, id: i.id, name: i.name,
      display_name: i.display_name || cleanDisplayName(i.name),
      category: i.category, group_name: i.group_name, provider: i.provider,
      adult: !!i.adult,
      logo_url: i.logo_url || "", accessible: !!i.accessible,
      availability: i.availability, demo_enabled: !!i.demo_enabled,
      demo_seconds: i.demo_seconds, epg: i.epg || [],
      sources: i.sources || [i], source_count: i.source_count || 1, raw: i }));
    const note = $("#tv-load-note");
    if (loadFailed) {
      note.hidden = false;
      note.innerHTML = `A grade demorou para carregar.
        <button class="text-btn" id="tv-retry">Tentar de novo</button>`;
      $("#tv-retry").onclick = () => { catalog = []; channelCatalog = null; render(); };
    } else if (!catalogItems.length) {
      note.hidden = false;
      note.innerHTML = (isAdmin()
        ? `Nenhum canal publicado na grade agora. Se a lista acabou de
           importar, aguarde e tente de novo; pendentes ficam em
           <a href="#/cliente"><b>Painel administrativo → Canais premium</b></a>.`
        : activeSub()
          ? `A grade completa aparece aqui assim que o fornecedor autorizado for publicado.`
          : `A grade completa aparece aqui assim que o fornecedor autorizado for publicado.
           Enquanto isso, experimente 1 hora grátis.`)
        + ` <button class="text-btn" id="tv-retry">Tentar de novo</button>`;
      $("#tv-retry").onclick = () => { catalog = []; channelCatalog = null; render(); };
    } else note.hidden = true;
    drawGuides(); draw();
    if (clientArea) startClientAuto();
    else if (!current && filtered[0]) select(filtered[0], true);
    else if (query && filtered.length && current &&
      !filtered.some((e) => e.uid === current.uid)) select(filtered[0], true);
    else if (current) updateInfo(current);
  })();
}

/* ---------- vitrine Filmes/Séries (metadados TMDB pt-BR) ----------
   Catálogo informativo separado da reprodução: o botão Assistir só é
   habilitado quando o título existe na lista autorizada do assinante.
   Sem chave TMDB no código público: cache gerado (tmdb-cache.js) +
   chave opcional do admin salva só neste navegador (localStorage).
   This product uses the TMDB API but is not endorsed or certified by TMDB. */
const TMDB_IMG = "https://media.themoviedb.org/t/p/";
const TMDB_GENRES = {28:"Ação",12:"Aventura",16:"Animação",35:"Comédia",80:"Crime",
  99:"Documentário",18:"Drama",10751:"Família",14:"Fantasia",36:"História",27:"Terror",
  10402:"Música",9648:"Mistério",10749:"Romance",878:"Ficção científica",10770:"Cinema TV",
  53:"Suspense",10752:"Guerra",37:"Faroeste",10759:"Ação e Aventura",10762:"Infantil",
  10763:"Notícias",10764:"Reality",10765:"Ficção e Fantasia",10766:"Novela",
  10767:"Talk Show",10768:"Guerra e Política"};
const tmdbKey = () => { try { return localStorage.getItem("maxflix_tmdb_key") || ""; } catch { return ""; } };
const tmdbLicensed = () => { try { return localStorage.getItem("maxflix_tmdb_license") === "1"; } catch { return false; } };
let tmdbLive = { movie: null, tv: null };
function tmdbNormalize(x, type) {
  const date = x.release_date || x.first_air_date || "";
  return { id: x.id, type,
    title: x.title || x.name || "Sem título",
    originalTitle: x.original_title || x.original_name || "",
    year: date ? Number(date.slice(0, 4)) : (x.year || null), releaseDate: date || "",
    rating: typeof x.vote_average === "number" ? Math.round(x.vote_average * 10) / 10
      : (typeof x.rating === "number" ? x.rating : null),
    genres: Array.isArray(x.genres) && x.genres.length && typeof x.genres[0] === "string" ? x.genres
      : (x.genre_ids || []).map(g => TMDB_GENRES[g]).filter(Boolean),
    poster: x.poster_path || x.poster || "", backdrop: x.backdrop_path || x.backdrop || "",
    overview: x.overview || "", popularity: x.popularity || 0,
    language: x.original_language || x.language || "" };
}
function tmdbCacheItems(type) {
  const c = window.MAXFLIX_TMDB_CACHE || {};
  return (type === "movie" ? c.movies || [] : c.series || []).map(x => tmdbNormalize(x, type));
}
const tmdbFetchCache = new Map();
async function tmdbFetch(path, params = {}, signal) {
  const key = tmdbKey(); if (!key) throw new Error("sem chave TMDB");
  const qs = new URLSearchParams({ language: "pt-BR", ...params });
  const headers = {};
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  else qs.set("api_key", key);
  const cacheKey = path + "?" + qs;
  if (!signal && tmdbFetchCache.has(cacheKey)) return tmdbFetchCache.get(cacheKey);
  const r = await fetch("https://api.themoviedb.org/3" + path + "?" + qs,
    { headers, signal });
  if (!r.ok) throw new Error("TMDB respondeu " + r.status);
  const text = await r.text();
  try { const data = JSON.parse(text);
    if (!signal) { if (tmdbFetchCache.size > 60) tmdbFetchCache.clear();
      tmdbFetchCache.set(cacheKey, data); }
    return data; }
  catch { throw new Error("TMDB respondeu sem dados"); }
}
async function tmdbItems(type) {
  const cached = tmdbCacheItems(type);
  if (!tmdbKey() || !tmdbLicensed()) return cached;
  if (tmdbLive[type]) return tmdbLive[type];
  try {
    const [pop, top] = await Promise.all([
      tmdbFetch(type === "movie" ? "/movie/popular" : "/tv/popular", { page: 1 }),
      tmdbFetch(type === "movie" ? "/movie/top_rated" : "/tv/top_rated", { page: 1 })]);
    const seen = new Map(cached.map(i => [i.id, i]));
    [...(pop.results || []), ...(top.results || [])].forEach(x => {
      const n = tmdbNormalize(x, type); if (n.poster) seen.set(n.id, { ...seen.get(n.id), ...n }); });
    tmdbLive[type] = [...seen.values()];
    return tmdbLive[type];
  } catch { return cached; }
}
const normTitle = (s) => String(s || "").toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
/* Animes vinculados (dono 31/12 15:34, Tokyo Revengers): titulo
   parecido dublado e legendado e o MESMO titulo -- um card so na
   guia, episodios vinculados e a melhor fonte escolhida entre
   todos os vinculos (dublado 1080p leve primeiro, regra atual).
   Temporada repetida (ex.: Temporada 1 com numeracao absoluta
   1..63 repetindo T2/T3/T4, ou temporada igual a outra) funde na
   temporada certa, sem apagar fonte: os ids viram altIds. */
const audioVariantOf = (name) => {
  const t = normTitle(name);
  if (/\bdublado\b|\bdub\b/.test(t)) return "dublado";
  if (/\blegendado\b|\bsub\b/.test(t)) return "legendado";
  return "";
};
function animeBaseTitle(name) {
  let t = " " + normTitle(name) + " ";
  t = t.replace(/\b(dublado|legendado|dual audio|audio portugues|portugues|dub|sub)\b/g, " ");
  t = t.replace(/\b(temporada|season)\s*\d+\b/g, " ");
  t = t.replace(/\b\d+(st|nd|rd|th) season\b/g, " ");
  t = t.replace(/\s(19|20)\d{2}\s*$/, " ");
  return t.replace(/\s+/g, " ").trim();
}
const metaLinkYear = (m) => {
  const y = String(m?.releaseInfo || m?.year || "").match(/(19|20)\d{2}/);
  return y ? y[0] : "";
};
/* Agrupa cards do mesmo titulo vindos de addons/variantes diferentes.
   Mesmo titulo base e ano compativel (igual ou um sem ano) = um grupo;
   remake de outro ano fica separado. Primario = melhor card. */
function linkMetas(entries) {
  const groups = [];
  const score = (e) => (/^tt\d+$/.test(String(e.meta.id || "")) ? 3 : 0)
    + (e.meta.poster ? 2 : 0) + (e.meta.imdbRating ? 1 : 0)
    + (audioVariantOf(e.meta.name) ? 0 : 2)
    + (e.addon?.searchOnly ? 0 : 1);
  for (const e of entries || []) {
    if (!e?.meta?.name) continue;
    const base = animeBaseTitle(e.meta.name), year = metaLinkYear(e.meta);
    if (!base) continue;
    let g = groups.find(x => x.base === base
      && (!x.year || !year || x.year === year));
    if (!g) { g = { base, year, primary: e, alts: [], variants: new Set() };
      groups.push(g); }
    if (!g.year && year) g.year = year;
    const dup = g.alts.some(x => x.addon?.manifestUrl === e.addon?.manifestUrl
      && String(x.meta.id) === String(e.meta.id));
    if (!dup) g.alts.push(e);
    const v = audioVariantOf(e.meta.name); if (v) g.variants.add(v);
    if (score(e) > score(g.primary)) g.primary = e;
  }
  return groups;
}
const epTitleKey = (v) => normTitle(v?.title || v?.name || "");
const epDateMs = (v) => {
  const t = Date.parse(v?.released || v?.firstAired || "");
  return Number.isFinite(t) ? t : null;
};
/* Funde episodios repetidos: mesmo T:E de vinculos diferentes,
   temporada igual a outra (titulos iguais) e numeracao absoluta
   na Temporada 1 repetindo as seguintes (datas/titulos conferem).
   Nada some: todo id vira altIds p/ buscar fonte em todos. */
function linkEpisodes(videos) {
  let list = (videos || []).filter(v => v && v.id)
    .map(v => ({ ...v, altIds: [...new Set([String(v.id),
      ...(v.altIds || []).map(String)])] }));
  const mergeInto = (keep, drop) => {
    keep.altIds = [...new Set([...keep.altIds, ...drop.altIds])];
    // Titulo diferente = episodio diferente: nao herda foto/data dele.
    const sameEp = !epTitleKey(keep) || !epTitleKey(drop)
      || epTitleKey(keep) === epTitleKey(drop);
    if (!epTitleKey(keep) && epTitleKey(drop)) keep.title = drop.title || drop.name;
    if (sameEp && !keep.thumbnail && drop.thumbnail) keep.thumbnail = drop.thumbnail;
    if (sameEp && !keep.released && drop.released) keep.released = drop.released;
    return keep;
  };
  /* Mesmo T:E vindo de fichas diferentes deduplica ANTES das
     fusoes (dono 31/12 16:24: Tokyo Revengers T4 com episodios da
     T1 e a T4 de verdade faltando). Sem isso, a contagem da
     numeracao absoluta quebrava e, no empate, o episodio errado
     (titulo repetido de outra temporada) ganhava do certo.
     Titulo que so existe nesta temporada ganha do repetido. */
  {
    const titleSeasons = new Map();
    for (const v of list) { const k = epTitleKey(v); if (!k) continue;
      if (!titleSeasons.has(k)) titleSeasons.set(k, new Set());
      titleSeasons.get(k).add(v.season || 0); }
    const scoreEp = (v) => { const k = epTitleKey(v);
      return (k && titleSeasons.get(k).size === 1 ? 4 : 0)
        + (k ? 2 : 0) + (v.thumbnail ? 1 : 0) + (v.released ? 1 : 0)
        + (new RegExp(":" + (v.season || 0) + ":" + (v.episode || 0) + "$")
            .test(String(v.id)) ? 2 : 0); };
    const byTE = new Map();
    for (const v of list) {
      const k = (v.season || 0) + ":" + (v.episode || 0) + ":"
        + ((v.season || v.episode) ? "" : String(v.id));
      const old = byTE.get(k);
      if (!old) { byTE.set(k, v); continue; }
      if (scoreEp(v) > scoreEp(old)) { mergeInto(v, old); byTE.set(k, v); }
      else mergeInto(old, v);
    }
    list = [...byTE.values()];
  }
  // Temporada repetida: titulos iguais nos mesmos episodios.
  const seasonsOf = () => [...new Set(list.map(v => v.season || 0))]
    .filter(x => x >= 1).sort((a, b) => a - b);
  for (const hi of seasonsOf()) for (const lo of seasonsOf()) {
    if (lo >= hi) continue;
    const a = list.filter(v => v.season === lo), b = list.filter(v => v.season === hi);
    if (!a.length || !b.length) continue;
    const byEp = new Map(a.map(v => [v.episode, v]));
    const pairs = b.filter(v => byEp.has(v.episode)
      && epTitleKey(v) && epTitleKey(v) === epTitleKey(byEp.get(v.episode)));
    if (pairs.length >= 3 && pairs.length >= Math.min(a.length, b.length) * 0.8) {
      pairs.forEach(v => mergeInto(byEp.get(v.episode), v));
      const drop = new Set(pairs);
      list = list.filter(v => !drop.has(v));
    }
  }
  // Numeracao absoluta na primeira temporada (Tokyo Revengers no
  // Filmes: T1 com 63 eps = 24+13+13+13, repetindo T2/T3/T4).
  const seasons = seasonsOf();
  if (seasons.length >= 2) {
    const first = seasons[0], rest = seasons.slice(1);
    const firstEps = list.filter(v => v.season === first);
    const restCount = rest.reduce((n, sn) =>
      n + list.filter(v => v.season === sn).length, 0);
    const proper = firstEps.length - restCount;
    if (proper >= 1 && firstEps.length > proper) {
      const byKey = new Map(list.map(v => [v.season + ":" + v.episode, v]));
      const moves = [];
      let offset = proper, checked = 0, matched = 0;
      for (const sn of rest) {
        const eps = list.filter(v => v.season === sn)
          .sort((x, y) => (x.episode || 0) - (y.episode || 0));
        for (const ep of eps) {
          const abs = byKey.get(first + ":" + (offset + (ep.episode || 0)));
          if (!abs) continue;
          checked++;
          const sameTitle = epTitleKey(abs) && epTitleKey(abs) === epTitleKey(ep);
          const da = epDateMs(abs), db = epDateMs(ep);
          const sameDate = da && db && Math.abs(da - db) <= 3 * 864e5;
          if (sameTitle || sameDate) matched++;
          moves.push([abs, ep]);
        }
        offset += eps.length;
      }
      if (checked >= 3 && matched >= checked * 0.6) {
        const drop = new Set();
        moves.forEach(([abs, ep]) => { mergeInto(ep, abs); drop.add(abs); });
        list = list.filter(v => !drop.has(v));
      }
    }
  }
  // Mesmo temporada:episodio de vinculos diferentes = um episodio so.
  const byKey = new Map();
  for (const v of list) {
    const k = (v.season || 0) + ":" + (v.episode || 0) + ":"
      + ((v.season || v.episode) ? "" : String(v.id));
    const old = byKey.get(k);
    if (!old) { byKey.set(k, v); continue; }
    const better = (x) => (epTitleKey(x) ? 2 : 0) + (x.thumbnail ? 1 : 0)
      + (x.released ? 1 : 0)
      + (new RegExp(":" + (x.season || 0) + ":" + (x.episode || 0) + "$")
          .test(String(x.id)) ? 2 : 0);
    if (better(v) > better(old)) { mergeInto(v, old); byKey.set(k, v); }
    else mergeInto(old, v);
  }
  return [...byKey.values()].sort((a, b) =>
    ((a.season || 9999) - (b.season || 9999))
    || ((a.episode || 0) - (b.episode || 0)));
}
/* Temporada/episodio declarado no nome da fonte ("T04 EP01",
   "S04E01", "Temporada 4 - Episodio 1"): fonte que declara outro
   episodio nao ganha da fonte certa (era o T4 tocando a T1). */
function declaredEpisode(st) {
  const txt = [st?.name, st?.title, st?.description,
    st?.behaviorHints?.filename].filter(Boolean).join(" ");
  const m = txt.match(/\bT(\d{1,2})\s*EP?(\d{1,3})\b/i)
    || txt.match(/\bS(\d{1,2})E(\d{1,3})\b/i)
    || txt.match(/\b(\d{1,2})x(\d{1,3})\b/)
    || txt.match(/(?:temporada|season)\s*(\d{1,2})[^\d]{0,12}(?:epis[oó]dio|episode)\s*(\d{1,3})/i);
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null;
}
/* Numeros absolutos do episodio vindos dos ids vinculados
   (T4E1 = absoluto 51 no id :1:51): fonte que declara o absoluto
   esta certa, nao e outro episodio. */
function absoluteEpisodes(ids, want) {
  return [...new Set((ids || []).map(id => {
    const m = String(id).match(/:(\d{1,2}):(\d{1,3})$/);
    return m && Number(m[2]) !== want?.episode ? Number(m[2]) : null;
  }).filter(Boolean))];
}
const declaredMatches = (st, want) => {
  const d = declaredEpisode(st);
  return !!d && ((d.season === want.season && d.episode === want.episode)
    || (want.absolute || []).includes(d.episode));
};
/* Item autorizado = título presente na lista do assinante (materials).
   Visitante não lê a lista, então nada é liberado para ele aqui. */
function authorizedItem(item) {
  if (!(activeSub() || isAdmin()) || !catalog.length) return null;
  const t = normTitle(item.title), o = normTitle(item.originalTitle);
  return catalog.find(c => { const n = normTitle(c.name);
    return n && ((t && (n === t || n.includes(t) || t.includes(n))) ||
                 (o && (n === o || n.includes(o)))); }) || null;
}
const tmdbPoster = (item, size = "w342") => item.poster
  ? (item.poster.startsWith("http") ? item.poster : TMDB_IMG + size + item.poster) : "";
const tmdbBackdrop = (item, size = "w1280") => item.backdrop
  ? (item.backdrop.startsWith("http") ? item.backdrop : TMDB_IMG + size + item.backdrop)
  : tmdbPoster(item, "w500");
function showcaseCard(item) {
  if (kidsActive() && !titleKidsOk(item.genres)) return `<section class="page wrap section">
    <div class="panel"><h3>🧒 Fora do perfil infantil</h3>
    <p class="muted">Este título não entra no perfil infantil (até ${kidsAgeLabel(kidsMaxAge())}).
    Troque de perfil no quadro da conta, no topo.</p>
    <a class="btn" href="${back}">Ver títulos infantis</a></div></section>`;
  const auth = authorizedItem(item);
  return `<a class="show-card" href="#/${item.type === "movie" ? "filme" : "serie"}?id=${item.id}"
    aria-label="${esc(item.title)}">
    <span class="show-poster">${item.poster
      ? `<img src="${esc(tmdbPoster(item, "w185"))}" srcset="${esc(tmdbPoster(item, "w185"))} 185w, ${esc(tmdbPoster(item))} 342w" sizes="(max-width:640px) 33vw, 200px" alt="Capa de ${esc(item.title)}" loading="lazy" decoding="async" onerror="this.parentElement.classList.add('no-img');this.remove()">`
      : ""}<span class="show-fallback">${esc(item.title)}</span>
      <span class="show-hd">HD</span>
      <span class="show-type">${item.type === "movie" ? "Filme" : "Série"}</span>
      ${isAdmin() ? '<span class="show-badge ok-badge">Liberado</span>' : auth ? '<span class="show-badge ok-badge">Na sua lista</span>' : ""}</span>
    <span class="show-meta"><b>${esc(item.title)}</b>
    <small><span>${item.year || ""}</span>${item.rating ? `<span class="show-star">★ ${String(item.rating).replace(".", ",")}</span>` : ""}</small></span></a>`;
}
function tmdbAttribution() {
  return `<p class="fine tmdb-credit">Dados e imagens de filmes e séries: <b>TMDB</b> (The Movie Database).
    This product uses the TMDB API but is not endorsed or certified by TMDB.
    Catálogo informativo: o botão Assistir só aparece para títulos da lista autorizada da sua assinatura.</p>`;
}
function showcaseSection(kind) {
  const type = kind === "Filmes" ? "movie" : "tv"; // Animes = series dos addons
  return `<section class="page wrap section showcase" data-showcase="${type}">
    <div class="page-head"><h2>${kind}</h2>
    <p>Capas, sinopses, notas e gêneros para você escolher. Assistir é liberado nos títulos da lista autorizada do seu plano.</p></div>
    <div class="searchbar"><input id="show-search" type="search" autocomplete="off"
      placeholder="Buscar ${kind.toLowerCase()} pelo título..." aria-label="Buscar ${kind}">
      <select id="show-sort" aria-label="Ordenar" style="width:auto">
        <option value="pop">Mais populares</option><option value="rating">Melhor nota</option>
        <option value="year">Mais recentes</option><option value="title">Título A–Z</option></select></div>
    <div class="chips" id="show-chips"></div><div id="addon-catalog"></div>
    <div id="show-body"></div>
  </section>`;
}
async function mountShowcase(kind) {
  const type = kind === "Filmes" ? "movie" : "tv";
  const animeGuide = kind === "Animes"; // guia propria (dono 31/12 21:52)
  const body = $("#show-body"), chipsEl = $("#show-chips");
  if (!body) return;
  /* Busca ligada ANTES de carregar vitrine/catálogo (print dele 30/12
     21:28, APK: digitou "Dragon ball" em Séries e nada pesquisou, sort
     continuou "Mais populares" e addons seguiram nos populares). Causa:
     o oninput só era ligado depois de await tmdbItems + ensureCatalog
     (grade inteira, milhares de itens) — quem digitava nesse intervalo
     perdia a busca, sem hero/chips na tela ainda. Agora estado e
     handlers nascem na hora; vitrine e catálogo chegam atrás e
     redesenham sem apagar o que foi digitado. */
  let items = [], genres = animeGuide
    ? ["Todos", "Romance", "Comédia", "Aventura", "Ação", "Drama",
       "Fantasia", "Ficção e Fantasia", "Terror", "Mistério", "Suspense"]
    : ["Todos"];
  let genre = "Todos", query = pendingSearch,
    sort = String(pendingSearch || "").trim().length >= 2 ? "year" : "pop",
    anime = animeGuide, searchResults = null, debounce = null, addonDebounce = null, searchAbort = null;
  if (pendingSearch && $("#show-search")) { $("#show-search").value = pendingSearch; pendingSearch = ""; }
  if ($("#show-sort")) $("#show-sort").value = sort;
  // A busca vale para a vitrine E para os catálogos dos addons (que ficam
  // logo abaixo da barra): antes ela só filtrava a vitrine pequena, lá
  // embaixo, e parecia que pesquisar não fazia nada.
  mountAddonCatalog(type === "movie" ? "movie" : "series", query, sort, animeGuide, genre).catch(() => {});
  const itemReleaseTime = (i) => { const t = Date.parse(i.releaseDate || "");
    return Number.isFinite(t) ? t : (i.year ? Date.UTC(i.year, 0, 1) : null); };
  const sortItems = (list) => [...list].sort((a, b) =>
    sort === "rating" ? ((b.rating ?? -1) - (a.rating ?? -1)) || ((b.popularity || 0) - (a.popularity || 0))
    : sort === "year" ? ((itemReleaseTime(b) ?? -1) - (itemReleaseTime(a) ?? -1))
      || ((b.rating ?? -1) - (a.rating ?? -1)) || ((b.popularity || 0) - (a.popularity || 0))
    : sort === "title" ? a.title.localeCompare(b.title, "pt-BR")
    : ((b.popularity || 0) - (a.popularity || 0)) || ((b.rating ?? -1) - (a.rating ?? -1)));
  const rail = (title, list) => list.length
    ? `<h3 class="rail-title">${esc(title)}</h3><div class="rail show-rail">${list.map(showcaseCard).join("")}</div>` : "";
  function draw() {
    // Dono 31/12 21:49-21:50: catalogo TMDB com estrelas REMOVIDO
    // inteiro de Filmes e Series (Em alta, Mais bem avaliados,
    // Lancamentos, generos e Todos -- sem fonte, nao tocava).
    // Ficam so os catalogos/addons que tocam (ex. Iracemaflix),
    // montados acima em #addon-catalog. Busca/genero seguem
    // valendo para os addons.
    body.innerHTML = "";
  }
  const bindChips = () => chipsEl.querySelectorAll("[data-genre]").forEach(ch => ch.onclick = () => {
    chipsEl.querySelectorAll("[data-genre]").forEach(x => x.classList.remove("on"));
    ch.classList.add("on"); genre = ch.dataset.genre;
    anime = animeGuide || genre === "Animes";
    // Genero vale p/ pagina inteira: catalogos dos addons (logo abaixo
    // dos chips) E vitrine. Antes so Animes recarregava os addons; os
    // outros generos so filtravam a vitrine fora da tela (print dele
    // 30/12 21:56: Animacao marcado e populares seguiam iguais).
    mountAddonCatalog(type === "movie" ? "movie" : "series", query, sort, anime, genre).catch(() => {});
    draw(); });
  // Ordenar vale para a página inteira: vitrine E catálogos dos addons.
  $("#show-sort").onchange = (e) => { sort = e.target.value; draw();
    mountAddonCatalog(type === "movie" ? "movie" : "series", query, sort, anime, genre).catch(() => {}); };
  $("#show-search").oninput = (e) => {
    const wasSearching = String(query || "").trim().length >= 2;
    query = e.target.value.trim(); searchResults = null;
    // Pesquisou um título: separa por lançamento, do mais novo p/ o mais
    // antigo (seletor mostra "Mais recentes"; ele pode trocar depois).
    if (!wasSearching && query.length >= 2) { sort = "year"; $("#show-sort").value = sort; }
    if (!query && sort === "year") { sort = "pop"; $("#show-sort").value = sort; }
    // Gênero marcado escondia o resultado da busca: pesquisar volta p/ Todos.
    if (query && genre !== "Todos") { genre = "Todos"; anime = false;
      chipsEl.querySelectorAll("[data-genre]").forEach(x =>
        x.classList.toggle("on", x.dataset.genre === "Todos")); }
    draw();
    // Reação imediata ao digitar: cabeçalho de resultados já, sem esperar
    // o debounce nem os addons; seq novo invalida a pintura dos
    // populares que ainda estiver chegando por trás.
    if (query.length >= 2) { addonCatalogSeq++;
      const slot = $("#addon-catalog");
      if (slot) slot.innerHTML =
        `<h3 style="margin-top:24px">Resultados para “${esc(query)}” · lançamento: mais novo → mais antigo</h3>
          <div id="addon-rails"><p class="muted">Pesquisando…</p></div>`; }
    clearTimeout(addonDebounce);
    addonDebounce = setTimeout(() =>
      mountAddonCatalog(type === "movie" ? "movie" : "series", query, sort, anime, genre).catch(() => {}),
      query ? 250 : 0);
    clearTimeout(debounce);
    searchAbort?.abort(); // pesquisa antiga cancelada ao digitar de novo
    if (query.length >= 2 && tmdbKey() && tmdbLicensed()) {
      const q = query;
      debounce = setTimeout(async () => {
        try {
          searchAbort = new AbortController();
          const data = await tmdbFetch(type === "movie" ? "/search/movie" : "/search/tv",
            { query: q, include_adult: "false", page: 1 }, searchAbort.signal);
          const found = (data.results || []).map(x => tmdbNormalize(x, type)).filter(i => i.poster);
          if (found.length && $("#show-search")?.value.trim() === q) {
            searchResults = found; draw(); }
        } catch { /* busca local já está na tela */ }
      }, 250);
    }
  };
  draw();
  if (animeGuide) { // categorias na hora, sem esperar TMDB
    chipsEl.innerHTML = genres.map(g =>
      `<button class="chip ${genre === g ? "on" : ""}" data-genre="${esc(g)}">${esc(g)}</button>`).join("");
    bindChips();
  }
  /* Vitrine chega atrás da busca já ligada. Catálogo da assinatura idem:
     ele só decide o selo "Na sua lista", nunca segura a pesquisa. */
  items = await tmdbItems(type);
  { const seen = new Set(); items = items.filter(i => {
      const k = i.id + "|" + normTitle(i.title);
      if (seen.has(k)) return false; seen.add(k); return true; }); }
  if (!body.isConnected) return;
  // Guia de Animes dentro de Séries (pedido dele): chip próprio logo após
  // Todos; o conteúdo vem dos catálogos de animação/anime dos addons.
  if (!animeGuide) genres = ["Todos",
    ...new Set(items.filter(i => titleKidsOk(i.genres)).flatMap(i => i.genres))]
    .filter(g => !kidsActive() || ["Todos","Animação","Família","Infantil","Aventura","Comédia","Fantasia"].includes(g))
    .slice(0, 15);
  // Do lado do chip Crime fica um botao +18 (dono 31/12 16:04):
  // clicou, pede o PIN; com o PIN certo libera as duas guias
  // Hentai e Porn dentro da area. So assinante logado ve, nunca
  // no perfil infantil nem visitante. Sem Crime, vai no fim.
  const adultChip = !animeGuide && user && (activeSub() || isAdmin()) && !kidsActive()
    ? '<a class="chip adult-chip" href="#/adulto" title="Área +18 (com PIN)">🔞 +18</a>' : "";
  chipsEl.innerHTML = genres.map(g =>
    `<button class="chip ${genre === g ? "on" : ""}" data-genre="${esc(g)}">${esc(g)}</button>`
    + (g === "Crime" ? adultChip : "")).join("")
    + (genres.includes("Crime") ? "" : adultChip);
  bindChips();
  // Sem destaque grande em Filmes/Séries (dono 31/12 16:14): a guia
  // abre direto na busca, gêneros e catálogos.
  // Digitou enquanto carregava (ou o campo veio preenchido): vale o que
  // está no campo agora, nunca o estado velho de quando a guia abriu.
  const typed = $("#show-search")?.value.trim() || "";
  if (typed !== query) $("#show-search").dispatchEvent(new Event("input", { bubbles: true }));
  else draw();
  if ((activeSub() || isAdmin()) && !catalog.length)
    ensureCatalog().then(() => { if (body.isConnected) draw(); }).catch(() => {});
}
async function pageShowcaseDetail(type, id) {
  let items = await withTimeout(tmdbItems(type), 5000, "tmdb_timeout")
    .catch(() => tmdbCacheItems(type));
  let item = items.find(i => String(i.id) === String(id));
  if (!item && tmdbKey() && tmdbLicensed()) {
    try { item = tmdbNormalize(await tmdbFetch(`/${type}/${encodeURIComponent(id)}`), type); }
    catch { /* cai no não encontrado */ } }
  const back = type === "movie" ? "#/filmes" : "#/series";
  if (!item) return `<section class="page wrap section">
    <p><a href="${back}" class="muted">← Voltar</a></p>
    <div class="panel"><h3>Título não encontrado na vitrine</h3>
    <p class="muted">Ele pode ter saído do cache. Volte e escolha outro título.</p>
    <a class="btn" href="${back}">Ver ${type === "movie" ? "filmes" : "séries"}</a></div></section>`;
  // Nao espera a grade inteira pra abrir a ficha: ela so decide se o
  // Assistir usa a lista; sem ela, admin/assinante usa os addons.
  if ((activeSub() || isAdmin()) && !catalog.length)
    ensureCatalog().catch(() => {});
  const auth = authorizedItem(item);
  const canWatch = auth && (activeSub() || isAdmin());
  const similar = items.filter(i => i.id !== item.id &&
    i.genres.some(g => item.genres.includes(g))).slice(0, 12);
  return `<section class="page wrap section">
    <p><a href="${back}" class="muted">← Voltar para ${type === "movie" ? "filmes" : "séries"}</a></p>
    <div class="cine-detail">
      <img class="cine-bg" src="${esc(tmdbBackdrop(item))}" alt="" onerror="this.remove()">
      <span class="cine-shade"></span>
      <div class="cine-content">
        ${item.poster ? `<img class="cine-poster" src="${esc(tmdbPoster(item))}" alt="Capa de ${esc(item.title)}" onerror="this.remove()">` : ""}
        <div class="cine-info">
          <div class="eyebrow">${type === "movie" ? "Filme" : "Série"}</div>
          <h2 class="cine-title">${esc(item.title)}</h2>
          ${item.originalTitle && item.originalTitle !== item.title
            ? `<p class="cine-original">${esc(item.originalTitle)}</p>` : ""}
          <p class="cine-facts">
            ${item.rating ? `<span class="cine-badge star">★ ${String(item.rating).replace(".", ",")}</span>` : ""}
            ${item.year ? `<span class="cine-badge">${item.year}</span>` : ""}</p>
          ${item.genres.length ? `<p class="cine-genres">${esc(item.genres.join(" · "))}</p>` : ""}
          <div class="cine-actions">${canWatch
            ? `<button class="cine-btn primary" id="show-watch" data-cat-id="${esc(auth.id)}">▶ Assistir</button>`
            : (isAdmin() || activeSub())
              ? `<button class="cine-btn primary" id="show-addon-watch"
                  data-title="${esc(item.originalTitle || item.title)}"
                  data-year="${item.year || ""}" data-mtype="${type === "movie" ? "movie" : "series"}">▶ Assistir</button>`
              : auth
              ? `<a class="cine-btn primary" href="#/planos">▶ Assinar para assistir</a>`
              : `<a class="cine-btn" href="#/planos">Ver planos</a>`}
            <button type="button" class="cine-btn ghost ${titleMark("favs", type + ":" + item.id) ? "on" : ""}" data-title-fav data-mark-key="${type}:${esc(item.id)}">${titleMark("favs", type + ":" + item.id) ? "★ Favorito" : "☆ Favoritar"}</button>
            <button type="button" class="cine-btn ghost ${titleMark("watched", type + ":" + item.id) ? "on" : ""}" data-title-watched data-mark-key="${type}:${esc(item.id)}">${titleMark("watched", type + ":" + item.id) ? "✓ Já vi" : "○ Já vi"}</button>
            <a class="cine-btn" href="${back}">← Voltar</a></div>
          <p class="cine-overview" data-synopsis>${esc(item.overview || "Sinopse ainda não disponível em português.")}</p>
          <div id="cine-credits-slot"></div>
          ${isAdmin() && !canWatch ? `<p class="muted">Admin vitalício: acesso liberado, sem pagamento. Assistir busca a fonte nos catálogos autorizados.</p>`
            : !auth ? `<p class="muted">Este título ainda não está na lista autorizada da MAXFLIX TV.</p>` : ""}
          <p class="fine">Ficha informativa TMDB nº ${esc(item.id)} · reprodução somente de conteúdo com distribuição autorizada.</p>
        </div>
      </div>
    </div>
    <div id="cine-cast-slot" data-cast-type="${type}" data-cast-id="${esc(item.id)}"
      data-cast-title="${esc(item.originalTitle || item.title)}"
      data-cast-year="${item.year || ""}"></div>
    ${similar.length ? `<h3 class="rail-title">Você também pode gostar</h3>
      <div class="rail show-rail">${similar.map(showcaseCard).join("")}</div>` : ""}
    ${tmdbAttribution()}
  </section>`;
}
function mountShowcaseDetail() {
  const b = $("#show-watch");
  if (b) b.onclick = () => playItem(b.dataset.catId);
  // Card da vitrine (Em alta/Mais bem avaliados, selo Liberado) abre
  // a ficha, mas o Assistir voltava pra guia sem tocar (dono 31/12
  // 21:35). Agora Assistir acha o titulo nos addons autorizados
  // (Cinemeta da o id IMDb) e abre a mesma ficha tocavel dos cards
  // de catalogo, com episodios e fontes PT primeiro.
  const aw = $("#show-addon-watch");
  if (aw) aw.onclick = async () => {
    aw.disabled = true; aw.textContent = "Buscando fonte…";
    try {
      const title = aw.dataset.title, year = aw.dataset.year;
      const cat = await addonFetch(CINEMETA_SEARCH,
        `/catalog/${aw.dataset.mtype}/top/search=${encodeURIComponent(title)}.json`,
        null, 6000);
      const hit = (cat.metas || []).find(x => /^tt\d+/.test(x.id || "")
        && normTitle(x.name) === normTitle(title)
        && (!year || String(x.releaseInfo || x.year || "").includes(year))
        && !isAdultMeta(x));
      if (!hit) { toast("Fonte não encontrada nos catálogos autorizados agora."); return; }
      const addons = [CINEMETA_SEARCH,
        ...(await loadAddons()).filter(x => x.enabled
          && !isAdultAddonConfig(x))];
      const fake = document.createElement("button");
      fake.dataset.addonMeta =
        `${CINEMETA_SEARCH.manifestUrl}|${aw.dataset.mtype}|${hit.id}`;
      fake.title = hit.name || title;
      const holder = document.createElement("div");
      holder.appendChild(fake); document.body.appendChild(holder);
      bindAddonMetaButtons(holder, addons);
      fake.click(); holder.remove();
    } catch { toast("Não deu para buscar a fonte agora. Tente de novo."); }
    finally { aw.disabled = false; aw.textContent = "▶ Assistir"; }
  };
  document.querySelector("[data-title-fav]")?.addEventListener("click", (e) =>
    toggleTitleMark("favs", e.currentTarget.dataset.markKey, e.currentTarget));
  document.querySelector("[data-title-watched]")?.addEventListener("click", (e) =>
    toggleTitleMark("watched", e.currentTarget.dataset.markKey, e.currentTarget));
  fillSynopsisPt(document.querySelector("[data-synopsis]"),
    document.querySelector("[data-synopsis]")?.textContent);
  // Elenco com fotinha na ficha da vitrine: credits do TMDB quando a
  // chave licenciada esta ligada; senao acha o id IMDb no Cinemeta
  // pelo titulo+ano e pega foto/personagem de la.
  const slot = $("#cine-cast-slot"); if (!slot) return;
  const type = slot.dataset.castType, mtype = type === "movie" ? "movie" : "series";
  (async () => {
    try {
      if (tmdbKey() && tmdbLicensed()) {
        const d = await tmdbFetch(`/${type}/${encodeURIComponent(slot.dataset.castId)}/credits`);
        const crew = d.crew || [], creditsSlot = $("#cine-credits-slot");
        if (creditsSlot) creditsSlot.innerHTML =
          creditLine("Direção", crew.filter(c => c.job === "Director")) +
          creditLine("Roteiro", crew.filter(c => ["Writer", "Screenplay"].includes(c.job)));
        const list = normalizeCast(d);
        if (list.length && slot.isConnected) {
          slot.innerHTML = castSectionHtml(list);
          if (list.some(c => !c.photo)) await fillCastPhotos(slot, mtype, null, list);
          return;
        }
      }
      const title = slot.dataset.castTitle, year = slot.dataset.castYear;
      const cat = await addonFetch(CINEMETA_SEARCH,
        `/catalog/${mtype}/top/search=${encodeURIComponent(title)}.json`, null, 6000);
      const hit = (cat.metas || []).find(x => /^tt\d+/.test(x.id || "")
        && normTitle(x.name) === normTitle(title)
        && (!year || String(x.releaseInfo || x.year || "").includes(year)));
      if (hit) await fillCastPhotos(slot, mtype, hit.id);
    } catch { /* sem elenco: ficha segue como estava */ }
  })();
}

/* ---------- Plataformas de streaming ----------
   Seção visual de descoberta por plataforma (pedido dele 30/12, layout
   moderno igual referência). A associação título↔plataforma vem SÓ de
   metadado real: watch providers do TMDB (chave licenciada do admin,
   região BR), catálogos dos addons ativados cujo nome/id é a plataforma
   (ex.: addon de catálogos de streaming) e itens da lista autorizada
   cujo fornecedor/grupo é a plataforma. Nada de título inventado nem
   página sugerindo parceria oficial: é organização do catálogo, com
   selo separando reprodução autorizada ("Na sua lista") de descoberta.
   Título em várias fontes aparece uma vez só (dedupe por título+ano). */
const PLATFORMS = [
  { id: "netflix", name: "Netflix", aliases: ["netflix"],
    bg: "linear-gradient(135deg,#1a0505,#0d0d0f 60%)", fg: "#e50914" },
  { id: "hbo-max", name: "HBO Max", aliases: ["hbo max", "hbomax", "hbo"],
    bg: "linear-gradient(135deg,#1b1035,#0d0a1f 60%)", fg: "#a78bfa" },
  { id: "disney-plus", name: "Disney+", aliases: ["disney plus", "disney+"],
    bg: "linear-gradient(135deg,#0a1e4a,#061233 60%)", fg: "#7dd3fc" },
  { id: "prime-video", name: "Prime Video", aliases: ["prime video", "amazon prime"],
    bg: "linear-gradient(135deg,#0b2a3d,#071a26 60%)", fg: "#38bdf8" },
  { id: "apple-tv-plus", name: "Apple TV+", aliases: ["apple tv plus", "apple tv+"],
    bg: "linear-gradient(135deg,#1c1c1e,#0a0a0c 60%)", fg: "#f5f5f7" },
  { id: "paramount-plus", name: "Paramount+", aliases: ["paramount plus", "paramount+"],
    bg: "linear-gradient(135deg,#0057d9,#003a8c 60%)", fg: "#ffffff" },
  { id: "crunchyroll", name: "Crunchyroll", aliases: ["crunchyroll"],
    bg: "linear-gradient(135deg,#3d1e05,#1f0f02 60%)", fg: "#f47521" },
];
const platformById = (id) => PLATFORMS.find(p => p.id === id) || null;
function platformMatches(platform, text) {
  const t = " " + normTitle(text) + " ";
  return platform.aliases.some(a => t.includes(" " + normTitle(a) + " ")
    || t.includes(" " + normTitle(a).replace(/ plus$/, "") + " plus "));
}
function platformsSection() {
  return `<div class="wrap section platforms-section">
    <div class="section-head"><div class="eyebrow">Catálogo de referência</div>
    <h2>Descubra por plataforma de origem</h2>
    <p>Referência pra você achar o que gosta: os títulos são organizados pela plataforma de origem. Isso não é assinatura dessas plataformas — você assiste ao que estiver na lista autorizada da MaxFlix.</p></div>
    <div class="platform-grid">${PLATFORMS.map(p => `
      <a class="platform-card" href="#/plataforma?id=${p.id}"
        style="background:${p.bg}" aria-label="Ver títulos de ${esc(p.name)}">
        <span class="platform-name" style="color:${p.fg}">${esc(p.name)}</span>
        <span class="platform-go">Explorar →</span></a>`).join("")}
    </div>
    <p class="fine">Catálogo de referência, sem parceria oficial com as plataformas citadas e sem assinatura delas incluída.
    Reprodução conforme a lista autorizada da sua assinatura.</p>
  </div>`;
}
function pagePlataformas() {
  return `<section class="page">${platformsSection()}</section>`;
}
function pagePlataforma(id) {
  const p = platformById(id);
  if (!p) return `<section class="page wrap section"><div class="panel">
    <h3>Plataforma não encontrada</h3><a class="btn" href="#/plataformas">Ver plataformas</a></div></section>`;
  return `<section class="page platform-page">
    <div class="platform-hero" style="background:${p.bg}">
      <p><a href="#/plataformas" class="muted">← Plataformas de streaming</a></p>
      <h2 style="color:${p.fg}">${esc(p.name)}</h2>
      <p>Filmes, séries, animes, lançamentos e populares associados a ${esc(p.name)} nos metadados do catálogo.</p>
      <p class="fine">Página de descoberta da MaxFlix TV, sem parceria oficial com ${esc(p.name)}.
      <b>▶ Na sua lista</b> = reprodução autorizada na sua assinatura · <b>Descoberta</b> = só ficha informativa.</p>
    </div>
    <div class="wrap">
      <div class="searchbar platform-filters">
        <input id="plat-search" type="search" autocomplete="off"
          placeholder="Pesquisar em ${esc(p.name)}..." aria-label="Pesquisar títulos">
        <select id="plat-genre" aria-label="Gênero"><option value="">Todos os gêneros</option></select>
        <select id="plat-year" aria-label="Ano"><option value="">Todos os anos</option></select>
        <select id="plat-lang" aria-label="Idioma"><option value="">Todos os idiomas</option></select>
        <select id="plat-sort" aria-label="Ordenar">
          <option value="pop">Mais populares</option><option value="year">Lançamentos</option>
          <option value="rating">Melhor nota</option><option value="title">Título A–Z</option></select>
      </div>
      <div class="chips" id="plat-chips"></div>
      <div id="plat-body"><div class="rail">${'<div class="skeleton show-skel"></div>'.repeat(6)}</div>
      <p class="muted">Carregando títulos de ${esc(p.name)}…</p></div>
      ${tmdbAttribution()}
    </div></section>`;
}
/* Junta as fontes sem duplicar: mesmo título+ano+tipo entra uma vez,
   somando os selos (autorizado ganha de descoberta). */
function mergePlatformItems(list) {
  const byKey = new Map();
  for (const i of list) {
    const k = i.type + "|" + normTitle(i.title) + "|" + (i.year || "");
    const old = byKey.get(k);
    if (!old) { byKey.set(k, i); continue; }
    byKey.set(k, { ...old, ...Object.fromEntries(
        Object.entries(i).filter(([, v]) => v !== "" && v != null && v !== 0)),
      authorized: old.authorized || i.authorized,
      tmdbId: old.tmdbId || i.tmdbId, catId: old.catId || i.catId,
      addonRef: old.addonRef || i.addonRef,
      popularity: Math.max(old.popularity || 0, i.popularity || 0),
      genres: [...new Set([...(old.genres || []), ...(i.genres || [])])] });
  }
  return [...byKey.values()];
}
/* Prazo por fonte: pagina de plataforma nao pode ficar no esqueleto
   para sempre (print dele 30/12 22:18, Netflix carregando sem fim).
   Cada fonte tem teto proprio; quem nao responder sai e as outras
   mostram o que tiverem — vazio honesto em vez de carregamento eterno. */
const platformTimeout = (promise, ms, fallback) => Promise.race([
  Promise.resolve(promise).catch(() => fallback),
  new Promise(r => setTimeout(() => r(fallback), ms))]);
async function platformTitles(platform) {
  const empty = { items: [], usedAddons: [] };
  // 1) TMDB watch providers (BR), só com chave licenciada do admin.
  const fromTmdb = async () => {
    const items = [];
    if (!tmdbKey() || !tmdbLicensed()) return { items, usedAddons: [] };
    for (const type of ["movie", "tv"]) {
      try {
        const prov = await tmdbFetch(`/watch/providers/${type}`, { watch_region: "BR" });
        const found = (prov.results || []).find(r =>
          platformMatches(platform, r.provider_name));
        if (!found) continue;
        for (const page of [1, 2]) {
          const data = await tmdbFetch(`/discover/${type}`, {
            watch_region: "BR", with_watch_providers: found.provider_id,
            with_watch_monetization_types: "flatrate", sort_by: "popularity.desc",
            include_adult: "false", page });
          (data.results || []).forEach(x => {
            const n = tmdbNormalize(x, type);
            if (n.poster) items.push({ ...n, tmdbId: n.id, authorized: false,
              posterUrl: tmdbPoster(n) }); });
        }
      } catch { /* segue nas outras fontes */ }
    }
    return { items, usedAddons: [] };
  };
  // 2) Catálogos dos addons ativados identificados como a plataforma.
  const fromAddons = async () => {
    const items = []; const usedAddons = [];
    const addons = (await loadAddons()).filter(a => a.enabled
      && !a.searchOnly && !isAdultAddonConfig(a));
    await Promise.all(addons.map(async (a) => {
      try {
        // Sem "signal" aqui: variavel nao existia nesta funcao e o
        // ReferenceError matava TODOS os addons em silencio — era por
        // isso que a tela de streaming nunca carregava titulo nenhum.
        const manifest = await addonManifest(a);
        const addonIsPlatform = platformMatches(platform,
          (a.name || "") + " " + (manifest.name || "") + " " + (manifest.id || ""));
        if (manifest.behaviorHints?.adult === true ||
            isAdultText(adultAddonContext(a, manifest))) return;
        const cats = (manifest.catalogs || []).filter(c =>
          !isAdultText(adultAddonContext(a, manifest, c)) &&
          (c.type === "movie" || c.type === "series") &&
          (addonIsPlatform || platformMatches(platform, (c.id || "") + " " + (c.name || ""))))
          .slice(0, 4);
        if (!cats.length) return;
        usedAddons.push(a);
        const playable = !addonBlockReason(a);
        for (const c of cats) {
          let metas = [];
          try { metas = await addonMetas(a, c, ""); } catch { continue; }
          metas.filter(m => m.name && !isAdultMeta(m)).slice(0, 60).forEach(m => items.push({
            title: m.name, type: c.type === "movie" ? "movie" : "tv",
            year: metaYear(m), rating: metaRating(m),
            genres: m.genres || [], overview: m.description || "",
            posterUrl: m.poster || "", popularity: 0,
            language: m.language || m.originalLanguage || "",
            releaseDate: m.released || "", authorized: playable,
            addonRef: a.manifestUrl + "|" + c.type + "|" + m.id }));
        }
      } catch { /* addon fora do ar não trava a página */ }
    }));
    return { items, usedAddons };
  };
  // 3) Lista autorizada do assinante: fornecedor/grupo = plataforma.
  const fromCatalog = async () => {
    const items = [];
    if (!(activeSub() || isAdmin())) return { items, usedAddons: [] };
    await ensureCatalog();
    catalog.filter(i => (i.kind === "movie" || i.kind === "series") &&
        !isAdultChannel(i) &&
        platformMatches(platform, (i.provider || "") + " " + (i.group_name || "")))
      .forEach(i => items.push({ title: i.name,
        type: i.kind === "movie" ? "movie" : "tv", year: null, rating: null,
        genres: i.category ? [i.category] : [], overview: "",
        posterUrl: i.logo_url || "", popularity: 0, language: "",
        releaseDate: "", authorized: true, catId: i.id }));
    return { items, usedAddons: [] };
  };
  // Fontes ao mesmo tempo, cada uma com prazo: a grade inteira do
  // assinante (milhares de itens) nao segura mais a pagina.
  const parts = await Promise.all([
    platformTimeout(fromTmdb(), 9000, empty),
    platformTimeout(fromAddons(), 12000, empty),
    platformTimeout(fromCatalog(), 12000, empty)]);
  const items = parts.flatMap(x => x.items);
  const usedAddons = parts.flatMap(x => x.usedAddons);
  // Título TMDB que também está na lista autorizada ganha o selo.
  const merged = mergePlatformItems(items)
    .filter(i => !isSlateHiddenTitle({ name: i.title,
      type: i.type === "movie" ? "movie" : "series" }));
  merged.forEach(i => { if (!i.authorized && authorizedItem(i)) i.authorized = true; });
  return { items: merged, usedAddons };
}
const LANG_LABELS = { pt: "Português", en: "Inglês", ja: "Japonês", es: "Espanhol",
  ko: "Coreano", fr: "Francês", de: "Alemão", it: "Italiano", hi: "Hindi" };
function platformCard(i) {
  /* Mesmo card moderno de Filmes/Séries: capa limpa 2/3, título em até
     2 linhas e ano · tipo · nota embaixo. Sem sinopse no card (ela mora
     no detalhe) e um selo só na capa, sem colidir com outro. */
  const badge = i.authorized
    ? '<span class="show-badge plat-badge ok-badge">▶ Na sua lista</span>'
    : '<span class="show-badge plat-badge discovery-badge">Descoberta</span>';
  const inner = `<span class="show-poster">${i.posterUrl
      ? `<img src="${esc(i.posterUrl)}" alt="Capa de ${esc(i.title)}" loading="lazy" decoding="async" onerror="this.parentElement.classList.add('no-img');this.remove()">` : ""}
    <span class="show-fallback">${esc(i.title)}</span>${badge}</span>
    <span class="show-meta"><b>${esc(i.title)}</b>
    <small><span>${[i.year, i.type === "movie" ? "Filme" : "Série"].filter(Boolean).join(" · ")}</span>${i.rating ? `<span class="show-star">★ ${String(i.rating).replace(".", ",")}</span>` : ""}</small></span>`;
  if (i.addonRef) return `<button class="show-card plat-card" title="${esc(i.title)}"
    data-addon-meta="${esc(i.addonRef)}">${inner}</button>`;
  if (i.tmdbId) return `<a class="show-card plat-card" title="${esc(i.title)}"
    href="#/${i.type === "movie" ? "filme" : "serie"}?id=${i.tmdbId}">${inner}</a>`;
  if (i.catId) return `<button class="show-card plat-card" title="${esc(i.title)}"
    data-cat-id="${esc(i.catId)}">${inner}</button>`;
  return `<span class="show-card plat-card" title="${esc(i.title)}">${inner}</span>`;
}
async function mountPlataforma(id) {
  const platform = platformById(id); const body = $("#plat-body");
  if (!platform || !body) return;
  let items = [], usedAddons = [];
  try { ({ items, usedAddons } = await platformTitles(platform)); }
  catch { /* cai no vazio honesto abaixo, sem esqueleto eterno */ }
  if (!body.isConnected) return;
  if (!items.length) {
    body.innerHTML = `<div class="panel"><h3>Nenhum título de ${esc(platform.name)} identificado ainda</h3>
      <p class="muted">Os metadados atuais (TMDB, catálogos dos addons ativados e lista autorizada)
      ainda não associam títulos a ${esc(platform.name)}. Nada é exibido sem essa identificação —
      explore enquanto isso as guias de filmes e séries.</p>
      <p><a class="btn" href="#/filmes">Ver filmes</a> <a class="outline" href="#/series">Ver séries</a></p></div>`;
    return;
  }
  let tab = "Todos", query = "", genre = "", year = "", lang = "", sort = "pop";
  const fill = (sel, values, label) => { const el = $(sel); if (!el) return;
    el.innerHTML = `<option value="">${label}</option>` +
      values.map(v => `<option value="${esc(v.value)}">${esc(v.label)}</option>`).join(""); };
  fill("#plat-genre", [...new Set(items.flatMap(i => i.genres))].sort()
    .map(g => ({ value: g, label: g })), "Todos os gêneros");
  fill("#plat-year", [...new Set(items.map(i => i.year).filter(Boolean))]
    .sort((a, b) => b - a).map(y => ({ value: y, label: y })), "Todos os anos");
  fill("#plat-lang", [...new Set(items.map(i => i.language).filter(Boolean))].sort()
    .map(l => ({ value: l, label: LANG_LABELS[l] || l.toUpperCase() })), "Todos os idiomas");
  const isAnime = (i) => i.genres.includes("Animação") || i.genres.includes("Animation")
    || (platform.id === "crunchyroll" && i.type === "tv");
  const tabs = ["Todos", "Filmes", "Séries", "Animes", "Lançamentos", "Populares"];
  $("#plat-chips").innerHTML = tabs.map((t, ix) =>
    `<button class="chip ${ix === 0 ? "on" : ""}" data-plat-tab="${t}">${t}</button>`).join("");
  const sortItems = (list) => [...list].sort((a, b) =>
    sort === "rating" ? ((b.rating ?? -1) - (a.rating ?? -1))
    : sort === "year" ? ((b.year ?? -1) - (a.year ?? -1)) || ((b.rating ?? -1) - (a.rating ?? -1))
    : sort === "title" ? a.title.localeCompare(b.title, "pt-BR")
    : ((b.popularity || 0) - (a.popularity || 0)) || ((b.rating ?? -1) - (a.rating ?? -1)));
  const rail = (title, list) => list.length
    ? `<h3 class="rail-title">${esc(title)}</h3><div class="rail show-rail">${list.map(platformCard).join("")}</div>` : "";
  function draw() {
    const filtered = sortItems(items.filter(i =>
      (!query || normTitle(i.title).includes(normTitle(query))) &&
      (!genre || i.genres.includes(genre)) &&
      (!year || String(i.year) === year) &&
      (!lang || i.language === lang) &&
      (tab === "Todos" || tab === "Populares" || tab === "Lançamentos" ||
        (tab === "Filmes" && i.type === "movie") ||
        (tab === "Séries" && i.type === "tv") ||
        (tab === "Animes" && isAnime(i)))));
    if (!filtered.length) {
      body.innerHTML = `<div class="panel"><h3>Nada encontrado</h3>
        <p class="muted">Tente limpar a pesquisa ou os filtros.</p></div>`; return; }
    const filtering = query || genre || year || lang || sort !== "pop";
    if (tab !== "Todos" || filtering) {
      const list = tab === "Lançamentos"
        ? [...filtered].sort((a, b) => ((b.year ?? -1) - (a.year ?? -1))) : filtered;
      body.innerHTML = `<h3 class="rail-title">${esc(platform.name)} · ${esc(tab)} (${list.length})</h3>
        <div class="show-grid">${list.map(platformCard).join("")}</div>`;
    } else {
      const thisYear = new Date().getFullYear();
      body.innerHTML =
        rail("Populares", sortItems(filtered).slice(0, 14)) +
        rail("Lançamentos", filtered.filter(i => i.year >= thisYear - 1)
          .sort((a, b) => b.year - a.year).slice(0, 14)) +
        rail("Filmes", filtered.filter(i => i.type === "movie").slice(0, 14)) +
        rail("Séries", filtered.filter(i => i.type === "tv").slice(0, 14)) +
        rail("Animes", filtered.filter(isAnime).slice(0, 14)) +
        `<h3 class="rail-title">Todos os títulos (${filtered.length})</h3>
         <div class="show-grid">${filtered.map(platformCard).join("")}</div>`;
    }
    bindAddonMetaButtons(body, usedAddons);
    body.querySelectorAll("[data-cat-id]").forEach(b =>
      b.onclick = () => playItem(b.dataset.catId));
  }
  $("#plat-chips").querySelectorAll("[data-plat-tab]").forEach(ch => ch.onclick = () => {
    $("#plat-chips").querySelectorAll("[data-plat-tab]")
      .forEach(x => x.classList.remove("on"));
    ch.classList.add("on"); tab = ch.dataset.platTab; draw(); });
  $("#plat-search").oninput = (e) => { query = e.target.value.trim(); draw(); };
  $("#plat-genre").onchange = (e) => { genre = e.target.value; draw(); };
  $("#plat-year").onchange = (e) => { year = e.target.value; draw(); };
  $("#plat-lang").onchange = (e) => { lang = e.target.value; draw(); };
  $("#plat-sort").onchange = (e) => { sort = e.target.value; draw(); };
  draw();
}

/* ---------- páginas ---------- */
/* ---------- página inicial moderna (v47) ----------
   Hero cinematográfico de ponta a ponta (igual Filmes/Séries aprovados),
   trilhas em alta com capas limpas, plataformas, benefícios,
   planos e CTA final — feita para a pessoa querer assinar. Só metadado
   real da vitrine; assistir continua só na lista autorizada. */
// v225 dono 01/01: arte com caixa de preco em branco; preco mensal
// dinamico sobreposto. Com ?ref= valido e preco publico do revendedor
// carregado do servidor (reseller_public_prices, mesma fonte dos
// planos), mostra o preco que o revendedor colocou; sem revendedor,
// codigo invalido ou consulta falhando, mostra o direto R$ 9,99.
const artePrecoMensal = () => {
  const p = FALLBACK_PLANS[0];
  return viaReseller() && validRefPrice(p, refPrices[p.id])
    ? Number(refPrices[p.id]) : p.price_cents;
};
function pageInicio() {
  const member = activeSub() || isAdmin();
  return `<section class="page home">
  <div class="home-hero" id="home-hero">
    <div class="hero-img home-hero-fallback" aria-hidden="true"></div>
    <img class="home-hero-bg" id="home-hero-bg" alt="" hidden>
    <span class="home-hero-shade" aria-hidden="true"></span>
    <div class="home-hero-copy">
      <div class="eyebrow"><span class="live-dot"></span>MAXFLIX TV · FILMES, SÉRIES E CANAIS AO VIVO</div>
      <h1 id="home-hero-title">${member ? "TV, filmes, séries e animes num só lugar." : "TV, filmes, séries e animes por R$ 9,99/mês"}</h1>
      <p class="home-hero-meta" id="home-hero-meta" hidden></p>
      <p class="home-hero-overview" id="home-hero-overview">${member
        ? "Sua assinatura está ativa. Assista aos seus conteúdos favoritos no celular, no computador e na TV — tudo em um só lugar."
        : "Teste grátis por 1 hora. Sem cadastro para testar e sem cobrança automática."}</p>
      ${member ? "" : `<p class="home-hero-what">Você assiste <b>canais de TV ao vivo, filmes, séries e animes</b> da lista autorizada, com <b>guia de canais com busca</b> e <b>próximo episódio</b> nas séries — no celular, na TV e no computador, na mesma conta. Dá pra assistir no navegador, sem instalar nada.</p>`}
      <div class="hero-actions">
        ${member
          ? (nativePlayer()
            ? `<a class="btn pulse-btn" href="#/canais">▶ Continuar assistindo</a>
             <a class="outline glass-btn" href="#/filmes">Explorar catálogo</a>`
            : `<a class="btn pulse-btn" href="#/download">↓ Baixar aplicativo</a>
             <a class="btn planos-blink hero-planos-btn" href="#/planos">Planos</a>`)
          : `<button class="btn pulse-btn" data-trial>▶ EXPERIMENTE 1 HORA GRÁTIS</button>
             <a class="outline glass-btn" id="home-hero-secondary" href="#/planos">Planos e pagamento</a>`}
          ${!member && !nativePlayer() ? `<a class="btn planos-blink hero-planos-btn" href="#/planos">Planos</a>` : ""}
      </div>
      ${member ? "" : `<p class="hero-trust-strip">Pix via Mercado Pago <span>•</span> Liberação automática <span>•</span> Renovação manual <span>•</span> Android e Windows</p>`}
      ${member ? "" : `<div class="home-price-pill">A partir de <strong>${money(chargePrice(FALLBACK_PLANS[0]))}</strong>/mês
        <span>· Pix e cartão · renovação manual, sem cobrança surpresa</span></div>`}
    </div>
    <div class="home-hero-dots" id="home-hero-dots" role="tablist" aria-label="Destaques"></div>
  </div>
  <div class="home-body">
    ${nativePlayer() ? "" : `<div class="wrap home-planos-link"><a class="planos-blink" href="#/planos">Planos</a></div>`}
    ${nativePlayer() ? "" : `<div class="wrap home-arte-wrap"><a class="home-arte" href="#/planos" aria-label="MaxFlix TV: TV, filmes, séries e animes, teste grátis de 1 hora, planos a partir de ${money(artePrecoMensal())} por mês. Ver planos.">
      <img src="assets/arte-maxflix-preco.svg?v=20270101arte225" alt="Arte da MaxFlix TV com teste grátis de 1 hora e planos a partir de ${money(artePrecoMensal())} por mês" loading="lazy" decoding="async">
      <span class="home-arte-preco" aria-hidden="true">${money(artePrecoMensal())} /mês</span>
    </a></div>`}
    ${member ? "" : realScreenSection()}
    ${member ? "" : howItWorksSection()}
    ${member ? "" : titleSearchSection()}
    <div id="home-continue">${continueWatchingRail()}</div>
    <div id="home-rails"></div>
    ${platformsSection()}
    <div class="wrap home-benefits">
      ${member ? "" : `<article><span class="benefit-ico">▶</span><b>1 hora grátis</b>
        <p>Teste a MaxFlix TV por 1 hora, sem cadastro, antes de pagar qualquer plano.</p></article>`}
      <article><span class="benefit-ico">⚡</span><b>Liberação automática</b>
        <p>Pagou no Pix ou cartão, o acesso libera sozinho após a confirmação.</p></article>
      <article><span class="benefit-ico">▣</span><b>Multidispositivos</b>
        <p>Celular, computador e TV com a mesma conta e assinatura.</p></article>
      <article><span class="benefit-ico">◆</span><b>Sem cobrança surpresa</b>
        <p>Renovação manual: você confirma cada período, nada renova sozinho.</p></article>
    </div>
    ${whatYouWatchSection()}
    <div class="wrap section home-plans">
      <div class="rail-head"><div><div class="eyebrow">Planos</div>
      <h2>Mais entretenimento. Menos gastos.</h2>
      <p>Valor total, período e renovação manual claros desde o começo.</p></div>
      <a class="rail-more" href="#/planos">Comparar planos →</a></div>
      <div class="plan-grid">${plans.map(planCard).join("")}</div>
      <p class="fine center" style="margin-top:16px">Pagamento via Mercado Pago (Pix e cartão).
      Pagou no Pix, libera sozinho em instantes — sem mandar comprovante.</p>
    </div>
    <div class="wrap home-quick" aria-label="Download e pagamento">
      <article class="home-quick-card home-quick-download" data-app-download>
        <span class="home-quick-ico" aria-hidden="true">↓</span>
        <div><div class="eyebrow">Aplicativos</div><h2>Baixe na guia Download</h2>
        <p>APK para celular/TV e programa para Windows ficam na guia Download, com o passo a passo de cada aparelho. Não quer instalar? Assista no navegador, sem baixar nada.</p></div>
        <div class="home-quick-actions"><a class="btn" href="#/download">Ir para Download</a></div>
      </article>
      <article class="home-quick-card home-quick-pay">
        <span class="home-quick-ico" aria-hidden="true">◆</span>
        <div><div class="eyebrow">Planos e pagamento</div><h2>Assine a partir de ${money(chargePrice(FALLBACK_PLANS[0]))}/mês</h2>
        <p>Pague no Pix ou cartão pelo Mercado Pago. Confirmou, o acesso libera sozinho — sem mandar comprovante.</p></div>
        <div class="home-quick-actions"><a class="btn" href="#/planos">Ver planos e pagar</a>
        <a class="outline" href="#/configuracoes">Minha assinatura</a></div>
      </article>
    </div>
    ${member ? "" : browserDevicesSection()}
    ${trustSection()}
    ${member ? "" : `<div class="wrap"><div class="home-final-cta">
      <h2>Pronto para assistir?</h2>
      <p>Comece com 1 hora grátis e, se gostar, assine a partir de ${money(chargePrice(FALLBACK_PLANS[0]))}/mês.</p>
      <div class="hero-actions" style="justify-content:center">
        <button class="btn pulse-btn" data-trial>▶ EXPERIMENTE 1 HORA GRÁTIS</button>
        <a class="outline glass-btn" href="#/planos">Planos e pagamento</a></div>
    </div></div>`}
    ${member ? "" : trustFaqSection()}
    <div class="wrap">${tmdbAttribution()}</div>
  </div></section>`;
}
let homeHeroTimer = null;
async function mountHome() {
  clearInterval(homeHeroTimer); homeHeroTimer = null;
  const railsEl = $("#home-rails");
  let movies = [], series = [];
  try { [movies, series] = await Promise.all([tmdbItems("movie"), tmdbItems("tv")]); }
  catch { /* home segue com hero da marca, plataformas e planos */ }
  // So-propaganda fora dos destaques/hero da home tambem.
  const notSlate = (i) => !isSlateHiddenTitle({ id: i.id, name: i.title,
    type: i.type === "movie" ? "movie" : "series" });
  movies = movies.filter(notSlate); series = series.filter(notSlate);
  if (route() !== "inicio" || !railsEl || !document.body.contains(railsEl)) return;
  if ((activeSub() || isAdmin()) && !catalog.length) {
    try { await ensureCatalog(); } catch { /* vitrine segue informativa */ } }
  const byPop = (a, b) => (b.popularity || 0) - (a.popularity || 0);
  const rail = (title, href, list) => list.length ? `
    <div class="wrap home-rail">
      <div class="rail-head"><h2>${esc(title)}</h2>
      <a class="rail-more" href="${href}">Ver tudo →</a></div>
      <div class="rail show-rail">${list.map(showcaseCard).join("")}</div>
    </div>` : "";
  const contEl = $("#home-continue");
  if (contEl && contEl.querySelector("[data-addon-meta]")) {
    loadAddons().then(list => bindAddonMetaButtons(contEl, list))
      .catch(() => {});
  }
  railsEl.innerHTML =
    rail("Filmes em alta", "#/filmes", [...movies].sort(byPop).slice(0, 14)) +
    rail("Séries em alta", "#/series", [...series].sort(byPop).slice(0, 14));
  // Hero rotativo com os destaques reais da vitrine (filme/série alternados)
  const topM = [...movies].filter(i => i.poster || i.backdrop).sort(byPop);
  const topS = [...series].filter(i => i.poster || i.backdrop).sort(byPop);
  const featured = [];
  for (let i = 0; featured.length < 5 && (topM[i] || topS[i]); i++) {
    if (topS[i]) featured.push(topS[i]);
    if (featured.length < 5 && topM[i]) featured.push(topM[i]);
  }
  const hero = $("#home-hero"), bg = $("#home-hero-bg"), title = $("#home-hero-title"),
    meta = $("#home-hero-meta"), overview = $("#home-hero-overview"),
    dots = $("#home-hero-dots"), secondary = $("#home-hero-secondary");
  if (!hero || !bg || !featured.length) return;
  let idx = 0;
  const show = (n) => {
    idx = (n + featured.length) % featured.length;
    const f = featured[idx];
    hero.classList.add("swap");
    setTimeout(() => {
      if (!document.body.contains(hero)) return;
      bg.src = tmdbBackdrop(f); bg.hidden = false;
      bg.onerror = () => { bg.hidden = true; };
      if (activeSub() || isAdmin()) title.textContent = f.title;
      meta.hidden = false;
      meta.textContent = [f.type === "movie" ? "Filme" : "Série", f.year || "",
        f.rating ? "★ " + String(f.rating).replace(".", ",") : "",
        (f.genres || []).join(", ")].filter(Boolean).join(" · ");
      if (f.overview && (activeSub() || isAdmin())) overview.textContent = f.overview;
      if (secondary) {
        secondary.textContent = "Ver detalhes";
        secondary.href = `#/${f.type === "movie" ? "filme" : "serie"}?id=${f.id}`;
      }
      dots.querySelectorAll("button").forEach((d, i) =>
        d.classList.toggle("on", i === idx));
      hero.classList.remove("swap");
    }, 220);
  };
  dots.innerHTML = featured.map((f, i) =>
    `<button role="tab" aria-label="Destaque: ${esc(f.title)}" data-home-dot="${i}"></button>`).join("");
  dots.querySelectorAll("[data-home-dot]").forEach(d =>
    d.onclick = () => { show(Number(d.dataset.homeDot)); restart(); });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const restart = () => {
    clearInterval(homeHeroTimer); homeHeroTimer = null;
    if (reduced || featured.length < 2) return;
    homeHeroTimer = setInterval(() => {
      if (!document.body.contains(hero) || route() !== "inicio") {
        clearInterval(homeHeroTimer); homeHeroTimer = null; return; }
      show(idx + 1);
    }, 7000);
  };
  hero.addEventListener("mouseenter", () => clearInterval(homeHeroTimer));
  hero.addEventListener("mouseleave", restart);
  show(0); restart();
}


/* ---------- como funciona + FAQ de confiança (v130, ChatGPT) ---------- */
/* ---------- tela real no hero (v132): prova visual honesta ---------- */
function realScreenSection() {
  return `<div class="wrap section home-real-screen" aria-label="Tela real da MaxFlix">
    <figure class="real-screen-figure">
      <img src="${window.MAXFLIX_TELA_REAL || ""}" loading="lazy"
        alt="Tela real da MaxFlix TV: guia de canais com busca ao lado do player">
      <figcaption>Tela real da MaxFlix — guia de canais com busca, do jeito que você vai usar.</figcaption>
    </figure>
    <div class="real-screen-copy">
      <div class="eyebrow">Sem maquiagem</div>
      <h2>É assim que a MaxFlix é de verdade</h2>
      <p>Guia de canais com busca, player grande e controles simples no celular,
      na TV e no computador. Nada de foto de propaganda: essa é a tela real do serviço.</p>
      <div class="hero-actions">
        <button class="btn" data-trial>▶ Testar grátis agora</button>
        <a class="outline" href="#/planos">Ver planos</a>
      </div>
      <p class="fine">Teste de 1 hora sem cadastro. O relógio só começa na primeira reprodução.</p>
    </div>
  </div>`;
}
function howItWorksSection() {
  const steps = [
    ["1", "Teste grátis", "1 hora grátis, sem cadastro: escolha um canal e aperte o play."],
    ["2", "Escolha o plano", "Mensal R$ 9,99 ou um plano maior, com desconto. Cadastro só aqui."],
    ["3", "Pague com Pix", "Pix pelo Mercado Pago, com QR Code e copia e cola."],
    ["4", "Acesso liberado", "Pagou, libera sozinho em instantes. É só entrar e assistir."],
  ];
  return `<div class="wrap section home-how" aria-label="Como funciona">
    <div class="rail-head"><div><div class="eyebrow">Como funciona</div>
    <h2>Do teste ao play em 4 passos</h2></div></div>
    <div class="how-grid">${steps.map(([n, t, d]) =>
      `<article><span class="how-num">${n}</span><b>${t}</b><p>${d}</p></article>`).join("")}</div>
  </div>`;
}
function trustFaqSection() {
  const q = [
    ["Preciso de cadastro para testar?", "Não. O teste de 1 hora é sem cadastro e sem cartão: toque em Teste grátis, escolha um canal e aperte o play. Cadastro só na hora de assinar."],
    ["Como recebo o acesso depois de pagar?", "Pagou no Pix pelo Mercado Pago, o acesso libera sozinho em instantes na sua conta, sem mandar comprovante. É só entrar com o e-mail e a senha criados na compra."],
    ["A renovação é automática?", "Não. A renovação é manual: nada cobra sozinho quando o período vence. Você renova só se quiser continuar, sem multa e sem pegadinha."],
    ["Em quais aparelhos funciona?", "Celular Android, TV Box e Smart TV Android (pelo APK), computador Windows (pelo programa) e direto no navegador, sem instalar nada — inclusive iPhone e Smart TV sem Android. A mesma conta vale em todos."],
    ["Onde baixo o aplicativo?", "Aqui no site, na guia Download, com passo a passo para celular, TV Box e Windows. Dentro do aplicativo não precisa baixar nada de novo: ele avisa e atualiza por dentro."],
    ["O que acontece quando vence?", "O acesso vale até o fim do período pago e depois pausa, sem cobrança nova. Para voltar, é só renovar o plano quando quiser."],
  ];
  return `<div class="wrap section home-faq" aria-label="Dúvidas de quem está chegando">
    <div class="rail-head"><div><div class="eyebrow">Antes de assinar</div>
    <h2>Dúvidas de quem está chegando</h2></div></div>
    <div class="faq">${q.map(([a, b]) =>
      `<details><summary>${a}</summary><p>${b}</p></details>`).join("")}</div>
    <p class="fine center" style="margin-top:16px">Outra dúvida? <a href="https://wa.me/5584998427802?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20MaxFlix%20TV%20e%20preciso%20de%20ajuda." target="_blank" rel="noopener">Fale no WhatsApp</a> ou <a href="#/suporte">com o suporte do site</a> · <a href="#/termos">Termos</a> · <a href="#/cancelamento">Cancelamento e reembolso</a></p>
  </div>`;
}

/* ---------- o que você assiste (v130): linguagem de cliente ----------
   Sem prometer canal fechado sem licença nem número inventado:
   o conteúdo é o da lista autorizada da assinatura. */
function whatYouWatchSection() {
  return `<div class="wrap section home-what" aria-label="O que você assiste na MaxFlix TV">
    <div class="rail-head"><div><div class="eyebrow">O que você assiste</div>
    <h2>TV ao vivo, filmes, séries e animes. Simples assim.</h2>
    <p>Tudo o que entra na sua assinatura vem da lista autorizada da MaxFlix TV.
    Você escolhe, aperta o play e assiste — no celular, na TV e no computador,
    com a mesma conta.</p></div></div>
    <div class="trust-grid what-grid">
      <article><span class="benefit-ico">▣</span><b>Canais de TV ao vivo</b>
        <p>Guia de canais com busca: digite o nome, ache o canal e assista na hora,
        igual TV normal, só que no seu aparelho.</p></article>
      <article><span class="benefit-ico">▶</span><b>Filmes</b>
        <p>Filme pra ver quando quiser, sem esperar horário: escolheu na lista
        autorizada, apertou o play, começou.</p></article>
      <article><span class="benefit-ico">⏭</span><b>Séries com próximo episódio</b>
        <p>Terminou um episódio, o próximo está ali, a um toque — sem caçar
        episódio por episódio.</p></article>
      <article><span class="benefit-ico">◆</span><b>Animes</b>
        <p>Animes da lista autorizada pra maratonar no celular, na TV ou no PC,
        do mesmo jeito que filme e série.</p></article>
      <article><span class="benefit-ico">⚡</span><b>Mesma conta em tudo</b>
        <p>Assinou uma vez, entra com a mesma conta no celular, na TV e no
        computador. Não precisa assinar de novo pra cada aparelho.</p></article>
      <article><span class="benefit-ico">◎</span><b>Sem instalar, se não quiser</b>
        <p>Dá pra assistir direto no navegador, sem baixar aplicativo nenhum.
        Instalar é só pra quem prefere o app na tela inicial.</p></article>
    </div>
  </div>`;
}


/* ---------- busca antes do teste + navegador iPhone/TV (v131) ----------
   Visitante procura filme/série/canal pelo nome sem cadastro e sem
   pagar. A resposta separa o que está na lista publicada da MaxFlix
   (nomes públicos da grade, sem URL de transmissão) do que só aparece
   na vitrine de referência (TMDB): referência não vira promessa de
   título/canal fechado sem licença. Adulto nunca aparece aqui. */
function titleSearchSection() {
  return `<div class="wrap section home-title-search" aria-label="Procurar título antes do teste">
    <div class="rail-head"><div><div class="eyebrow">Antes de testar</div>
    <h2>Procure o que você quer assistir</h2>
    <p>Digite o nome do filme, da série ou do canal e veja se ele está na lista
    da MaxFlix — sem cadastro e sem pagar nada pra procurar.</p></div></div>
    <form class="title-search-form" id="title-search-form" role="search">
      <input id="title-search-input" type="search" autocomplete="off"
        placeholder="Ex.: nome do filme, série ou canal"
        aria-label="Procurar filme, série ou canal pelo nome">
      <button class="btn" type="submit">Procurar</button>
    </form>
    <div id="title-search-results" aria-live="polite"></div>
    <p class="fine">A busca mostra o que está na lista autorizada da assinatura.
    Título que só aparece na vitrine de referência não é promessa de reprodução:
    você assiste ao que estiver na lista autorizada do seu plano.</p>
  </div>`;
}
function browserDevicesSection() {
  return `<div class="wrap section home-browser-devices" aria-label="iPhone e Smart TV pelo navegador">
    <article class="browser-devices-card">
      <span class="benefit-ico">◎</span>
      <div><div class="eyebrow">Sem instalar</div>
      <h2>Tem iPhone ou Smart TV? Assista direto no navegador, sem instalar</h2>
      <ol class="install-steps">
        <li>Abra <b>este site</b> no navegador do iPhone ou da Smart TV, mesmo sem Android</li>
        <li>Faça o <b>teste grátis de 1 hora</b>, sem cadastro</li>
        <li>Assinou? Entre com a <b>mesma conta</b> no navegador do aparelho e assista</li>
      </ol>
      <p class="fine">Não precisa baixar aplicativo nenhum nesses aparelhos.</p></div>
      <div class="home-quick-actions">
        <button class="btn" data-trial>▶ Teste grátis 1h</button>
        <a class="outline" href="#/download">Ver outros aparelhos</a>
      </div>
    </article>
  </div>`;
}
function mountTitleSearch() {
  const form = $("#title-search-form"), input = $("#title-search-input"),
    box = $("#title-search-results");
  if (!form || !input || !box) return;
  let seq = 0;
  const kindLabel = (k) => k === "movie" ? "Filme" : k === "series" ? "Série" : "Canal";
  const trialInvite = (text) => `<p>${text}</p>
    <div class="hero-actions"><button class="btn" data-title-trial>▶ Teste grátis 1h, sem cadastro</button>
    <a class="outline" href="#/planos">Ver planos</a></div>`;
  const bindTrial = () => {
    box.querySelectorAll("[data-title-trial]")
      .forEach(b => b.onclick = openTrialSignup);
    // Item que esta na lista: teste direto mirando o titulo/canal.
    box.querySelectorAll("[data-title-trial-item]").forEach(b => b.onclick = () => {
      const item = (box._trialItems || [])[Number(b.dataset.titleTrialItem)];
      if (item) { try { sessionStorage.setItem("maxflix_trial_target",
        JSON.stringify({ name: item.display_name || item.name,
          kind: item.kind, category: item.category || "" })); } catch {} }
      openTrialSignup();
    });
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q.length < 2) {
      box.innerHTML = `<div class="panel"><p class="muted">Digite pelo menos 2 letras do nome que você procura.</p></div>`;
      return;
    }
    const my = ++seq;
    box.innerHTML = `<div class="panel"><p class="muted">Procurando “${esc(q)}” na lista da MaxFlix…</p></div>`;
    const like = "%" + q.replace(/[%_\\]/g, "\\$&") + "%";
    let inList = [], listError = false;
    try {
      const { data, error } = await supa.from("materials")
        .select("id,name,group_name,category,kind,access_level,availability,enabled")
        .eq("enabled", true).ilike("name", like).limit(60);
      if (error) throw error;
      const seen = new Set();
      inList = (data || []).map(normalizeChannel).filter(i =>
        ["subscriber", "free"].includes(i.access_level) &&
        i.availability !== "offline" && ppvVisible(i) && !isAdultChannel(i) &&
        !DEMO_BLOCKED.test(i.name || ""))
        .filter(i => { const k = i.kind + "|" + normTitle(i.display_name || i.name);
          if (seen.has(k)) return false; seen.add(k); return true; })
        .slice(0, 12);
    } catch { listError = true; }
    // Vitrine de referência (TMDB): só pra pessoa reconhecer o título;
    // nunca conta como "tem na MaxFlix" sozinha.
    let reference = [];
    try {
      const [movies, series] = await Promise.all([tmdbItems("movie"), tmdbItems("tv")]);
      const nq = normTitle(q);
      reference = [...movies, ...series]
        .filter(i => normTitle(i.title + " " + (i.originalTitle || "")).includes(nq))
        .slice(0, 6);
      if (!reference.length && tmdbKey() && tmdbLicensed()) {
        const found = await Promise.all(["movie", "tv"].map(async (type) => {
          try {
            const d = await tmdbFetch("/search/" + type,
              { query: q, include_adult: "false", page: 1 });
            return (d.results || []).map(x => tmdbNormalize(x, type));
          } catch { return []; }
        }));
        reference = found.flat().slice(0, 6);
      }
    } catch { /* referência é opcional; a lista manda */ }
    if (my !== seq || !box.isConnected) return;
    if (inList.length) {
      box.innerHTML = `<div class="panel title-search-found">
        <h3>✓ Está na lista da MaxFlix</h3>
        <ul class="title-search-list">${inList.map((i, ix) =>
          `<li><b>${esc(i.display_name || i.name)}</b>
           <span>${kindLabel(i.kind)}${i.category ? " · " + esc(i.category) : ""}</span>
           <button class="btn title-trial-btn" data-title-trial-item="${ix}">▶ Testar grátis agora</button></li>`).join("")}</ul>
        <p>Achou o que procurava. Toque em <b>Testar grátis agora</b>: o teste de
        1 hora começa sem cadastro e o relógio só conta a partir da primeira
        reprodução. No teste você assiste aos canais autorizados; filme e série
        da lista você assiste com a assinatura ativa.</p>
        <div class="hero-actions"><a class="outline" href="#/planos">Ver planos</a></div>
      </div>`;
      box._trialItems = inList;
    } else if (reference.length) {
      box.innerHTML = `<div class="panel">
        <h3>“${esc(q)}” aparece na vitrine de referência, mas não confirmamos na lista</h3>
        <ul class="title-search-list">${reference.map(i =>
          `<li><b>${esc(i.title)}</b><span>${i.type === "movie" ? "Filme" : "Série"}${i.year ? " · " + i.year : ""} · referência</span></li>`).join("")}</ul>
        ${trialInvite("Não prometemos título fora da lista autorizada. Faça o teste grátis de 1 hora pra ver o que tem pra assistir antes de pagar.")}
      </div>`;
    } else {
      box.innerHTML = `<div class="panel">
        <h3>Não achamos “${esc(q)}” na lista</h3>
        ${trialInvite(listError
          ? "A busca na lista não respondeu agora. Faça o teste grátis de 1 hora, sem cadastro, pra conhecer o que tem pra assistir."
          : "Esse título ou canal não apareceu na lista autorizada. Faça o teste grátis de 1 hora, sem cadastro, pra ver o que tem pra assistir antes de pagar.")}
      </div>`;
    }
    bindTrial();
  };
}

/* ---------- confiança de marca (v129): só prova verdadeira ---------- */
function trustSection() {
  return `<div class="wrap section home-trust" aria-label="Confiança MaxFlix TV">
    <div class="rail-head"><div><div class="eyebrow">Confiança</div>
    <h2>Quem é a MaxFlix TV</h2>
    <p>A MaxFlix TV é um serviço brasileiro de TV, filmes, séries e animes por
    assinatura, com conteúdo conforme a lista autorizada. Sem promessa milagrosa:
    você testa antes, paga pelo Mercado Pago e renova só se quiser.</p></div></div>
    <div class="trust-grid">
      <article><span class="benefit-ico">▶</span><b>Teste antes de pagar</b>
        <p>1 hora grátis, sem cadastro e sem cartão. Tocou, assistiu — só assina se gostar.</p></article>
      <article><span class="benefit-ico">⚡</span><b>Pix pelo Mercado Pago</b>
        <p>Pagamento processado pelo Mercado Pago, com liberação automática:
        pagou no Pix, o acesso libera sozinho em instantes, sem mandar comprovante.</p></article>
      <article><span class="benefit-ico">◆</span><b>Sem cobrança surpresa</b>
        <p>Renovação manual: nada cobra sozinho no seu cartão. Venceu e não renovou,
        simplesmente para — sem multa e sem pegadinha.</p></article>
      <article><span class="benefit-ico">↓</span><b>Aplicativos atualizados</b>
        <p>APK v1.4.1 para celular/TV e programa Windows v1.0.20, os dois com
        atualização dentro do próprio aplicativo.</p></article>
      <article><span class="benefit-ico">✉</span><b>Suporte de verdade</b>
        <p>Dúvida ou problema de acesso? Fale com uma pessoa no <a href="https://wa.me/5584998427802?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20MaxFlix%20TV%20e%20preciso%20de%20ajuda." target="_blank" rel="noopener">WhatsApp</a>,
        pergunte ao Muse no <a href="#/suporte">suporte do site</a> ou acompanhe o canal
        <a href="https://t.me/maxtyzz_ofertas" target="_blank" rel="noopener">@maxtyzz_ofertas no Telegram</a>.</p></article>
      <article><span class="benefit-ico">§</span><b>Regras claras</b>
        <p>Leia antes de assinar: <a href="#/termos">Termos de uso</a>,
        <a href="#/privacidade">Privacidade</a> e
        <a href="#/cancelamento">Cancelamento e reembolso</a>, em linguagem simples.</p></article>
    </div>
  </div>`;
}
const LEGAL_PAGES = {
  termos: {
    eyebrow: "Regras claras", title: "Termos de uso",
    intro: "Em linguagem simples: o que a MaxFlix TV é, quanto custa e como funciona.",
    sections: [
      ["O que é a MaxFlix TV", "Serviço brasileiro de assinatura para assistir a canais de TV, filmes, séries e animes no celular, na TV e no computador. O conteúdo disponível é o da lista autorizada da sua assinatura — não prometemos canal ou título fora dessa lista."],
      ["Teste grátis", "Você pode testar por 1 hora, sem cadastro e sem cartão, antes de pagar qualquer plano. O teste é para conhecer o serviço; a área +18 não abre no teste."],
      ["Planos e preços", "Mensal R$ 9,99, trimestral R$ 26,90, semestral R$ 49,90 e anual R$ 89,90. O cadastro só é pedido na hora da compra, para a assinatura ficar na sua conta."],
      ["Pagamento e renovação", "O pagamento é processado pelo Mercado Pago (Pix e cartão). Pagou no Pix, o acesso libera sozinho em instantes. A renovação é manual: nada é cobrado automaticamente quando o período vence — você renova se quiser continuar."],
      ["Sua conta", "A assinatura é pessoal, ligada à conta criada na compra. Guarde sua senha e não compartilhe o acesso. A mesma conta funciona no site, no APK e no programa Windows."],
      ["Área +18", "Conteúdo adulto, quando disponível na sua lista, fica em área separada, só para maiores de 18 anos e protegida por PIN. Ao ativar, você confirma que é maior de idade."],
      ["Suporte", "Problema de acesso, pagamento ou canal que não toca: fale com uma pessoa pelo WhatsApp (botão na aba Suporte e no rodapé) ou pergunte ao Muse na aba Suporte do site."],
    ],
  },
  privacidade: {
    eyebrow: "Regras claras", title: "Privacidade",
    intro: "Quais dados a MaxFlix TV usa e para quê, sem juridiquês.",
    sections: [
      ["Dados da conta", "Na compra, pedimos nome e e-mail para criar sua conta e liberar a assinatura. Sem compra, sem cadastro: o teste grátis não pede seus dados pessoais."],
      ["Pagamento", "Pix e cartão são processados pelo Mercado Pago. Os dados do cartão são digitados no ambiente seguro do Mercado Pago — a MaxFlix TV não guarda o número do seu cartão."],
      ["Teste grátis", "Para controlar a 1 hora de teste e evitar abuso, guardamos um identificador do aparelho. Ele não serve para te identificar pelo nome."],
      ["Uso do serviço", "Guardamos o necessário para o serviço funcionar: sua assinatura, favoritos e histórico de reprodução na sua conta. Não vendemos seus dados pessoais."],
      ["Seus direitos", "Quer ver, corrigir ou apagar os dados da sua conta? Peça pelo WhatsApp de suporte (botão na aba Suporte e no rodapé) ou pela aba Suporte do site, informando o e-mail da conta."],
    ],
  },
  cancelamento: {
    eyebrow: "Regras claras", title: "Cancelamento e reembolso",
    intro: "Sem letra miúda: como parar de pagar e o que fazer se algo der errado.",
    sections: [
      ["Cancelar é só não renovar", "A renovação é manual e nada cobra sozinho. Se não quiser continuar, é só não renovar: o acesso vale até o fim do período já pago e depois para, sem multa e sem cobrança nova."],
      ["Teste antes de decidir", "Antes de pagar, use a 1 hora grátis sem cadastro para conhecer o serviço no seu aparelho. Assim você só assina se funcionar bem para você."],
      ["Problema de acesso ou pagamento", "Pagou e não liberou, liberou errado ou o acesso caiu? Fale pelo WhatsApp de suporte (botão na aba Suporte e no rodapé) ou pela aba Suporte do site, informando o e-mail da conta, a data e o valor do pagamento. A gente confere o seu caso e resolve o acesso ou o pagamento conforme a situação."],
      ["Reembolso", "Não prometemos devolução automática: cada caso de problema de acesso ou pagamento é analisado pelo suporte. Por isso o teste grátis existe — para você confirmar que funciona antes de pagar."],
    ],
  },
};
function pageLegal(kind) {
  const p = LEGAL_PAGES[kind];
  return `<section class="page wrap section legal-page">
    <div class="section-head"><div class="eyebrow">${p.eyebrow}</div>
    <h2>${p.title}</h2><p>${p.intro}</p></div>
    <div class="legal-body">${p.sections.map(([h, t]) =>
      `<article><h3>${h}</h3><p>${t}</p></article>`).join("")}</div>
    <p class="fine center" style="margin-top:24px">
      <a href="#/termos">Termos de uso</a> · <a href="#/privacidade">Privacidade</a> ·
      <a href="#/cancelamento">Cancelamento e reembolso</a> · <a href="#/suporte">Suporte</a> · <a href="https://wa.me/5584998427802?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20MaxFlix%20TV%20e%20preciso%20de%20ajuda." target="_blank" rel="noopener">WhatsApp</a></p>
  </section>`;
}

function pagePlanos() {
  return `<section class="page wrap section">
    <div class="section-head"><div class="eyebrow">Nossos planos</div>
    <h2>Mais entretenimento. Menos gastos.</h2>
    <p>Escolha o plano ideal e aproveite tudo que a MAXFLIX TV tem para oferecer. Valor total, período e renovação manual claros, sem surpresa.</p></div>
    <div class="plan-grid" id="plan-grid">${plans.map(planCard).join("")}</div>
    <div class="compare"><table><tr><th>Plano</th><th>Total cobrado</th><th>Por mês</th><th>Economia</th><th>Renovação</th></tr>
    ${plans.map(p => `<tr class="${p.duration_months === 1 ? "best" : ""}"><td>${esc(p.name)}${p.duration_months === 1 ? " ★ Comece por aqui" : ""}</td>
      <td>${money(chargePrice(p))}</td><td>${money(Math.round(chargePrice(p) / p.duration_months))}</td>
      <td>${(viaReseller() ? resellerPrice(FALLBACK_PLANS[0]) : 999) * p.duration_months - chargePrice(p) > 0 ? money((viaReseller() ? resellerPrice(FALLBACK_PLANS[0]) : 999) * p.duration_months - chargePrice(p)) : "—"}</td>
      <td>Manual, você confirma</td></tr>`).join("")}</table></div>
    <p class="fine center" style="margin-top:16px">🔒 Pagamento via Mercado Pago (Pix e cartão). Pagou no Pix, libera sozinho em instantes. Renovação manual, sem cobrança automática. Antes de pagar, teste 1 hora grátis, sem cadastro. Dúvida? <a href="https://wa.me/5584998427802?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20MaxFlix%20TV%20e%20preciso%20de%20ajuda." target="_blank" rel="noopener">Fale no WhatsApp</a> ou <a href="#/suporte">com o suporte do site</a> · <a href="#/termos">Termos</a> · <a href="#/cancelamento">Cancelamento e reembolso</a></p>
  </section>`;
}
function pageComo() {
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Como funciona</div><h2>Comece em três passos</h2></div>
    <div class="steps">
    <article><span class="step-icon">01</span><h3>Experimente grátis</h3><p>Experimente 1 hora grátis e explore o catálogo.</p></article>
    <article><span class="step-icon">02</span><h3>Escolha e pague</h3><p>Selecione o plano e pague pelo Mercado Pago, no Pix ou cartão. Pagou no Pix, libera sozinho em instantes.</p></article>
    <article><span class="step-icon">03</span><h3>Assista onde quiser</h3><p>Acesse sua conta no celular, computador e dispositivos compatíveis, com validade e renovação sob seu controle.</p></article>
    </div><p class="center" style="margin-top:30px"><a class="btn" href="#/canais">EXPERIMENTAR GRÁTIS</a> <a class="outline" href="#/planos">Ver planos</a></p></section>`;
}
const APK_FILE = "MaxFlix-TV-1.4.1.apk";
const APK_SHA256 = "8941fed74f6d770e80e81e7a37644c9dc27235c0a75cd7aa11c8f3cc60a1fef0";
async function downloadApk(btn) {
  const label = btn ? btn.textContent : "";
  try {
    if (btn) { btn.disabled = true; btn.textContent = "Baixando o APK…"; }
    const parts = await Promise.all(Array.from({ length: 16 }, async (_, i) => {
      const r = await fetch("downloads/" + APK_FILE + ".b64.part" + String(i + 1).padStart(2, "0"),
        { cache: "no-cache" });
      if (!r.ok) throw new Error("download indisponível (" + r.status + ")");
      return r.text();
    }));
    const b64 = parts.join("").replace(/\s+/g, "");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes],
      { type: "application/vnd.android.package-archive" }));
    const a = document.createElement("a");
    a.href = url; a.download = APK_FILE; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (btn) btn.textContent = "APK baixado — toque no arquivo para instalar";
  } catch (e) {
    if (btn) btn.textContent = "Não baixou. Toque para tentar de novo";
  } finally {
    if (btn) setTimeout(() => { btn.disabled = false; if (btn.textContent.startsWith("Baixando")) btn.textContent = label; }, 4000);
  }
}
const EXT_FILE = "MaxFlix-Extensao-Chrome-1.1.0.zip";
const WIN_VERSION = "1.0.23";
const WIN_SIZE = "132,2 MB";
const WIN_SHA256 = "e76ea68b3c6879674ff3befb82432bdf4e84b4e413e34621522c65cb13d5c7cc";
const WIN_URL = "https://github.com/Maxtyzz/maxflix-tv/releases/latest/download/MaxFlix-TV-Setup.exe";
// Instalador Windows em partes no proprio site (release sem asset
// travava o aviso de atualizacao, dono 31/12 22:39): monta igual
// ao APK, sem depender de anexar na release.
const WIN_PARTS = 337;
async function downloadWin(btn) {
  const label = btn ? btn.textContent : "";
  try {
    if (btn) btn.disabled = true;
    const chunks = new Array(WIN_PARTS);
    let done = 0;
    const queue = Array.from({ length: WIN_PARTS }, (_, i) => i);
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const i = queue.shift();
        const r = await fetch("downloads/MaxFlix-TV-1.0.23-Setup.exe.b64.part" +
          String(i + 1).padStart(2, "0"), { cache: "no-cache" });
        if (!r.ok) throw new Error("download indisponível (" + r.status + ")");
        chunks[i] = await r.text();
        if (btn) btn.textContent = `Baixando o Windows… ${Math.round(++done / WIN_PARTS * 100)}%`;
      }
    }));
    const bin = atob(chunks.join("").replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes],
      { type: "application/octet-stream" }));
    const a = document.createElement("a");
    a.href = url; a.download = "MaxFlix-TV-Setup.exe";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (btn) btn.textContent = "Instalador baixado — abra o arquivo";
  } catch (e) {
    if (btn) btn.textContent = "Não baixou. Toque para tentar de novo";
  } finally {
    if (btn) setTimeout(() => { btn.disabled = false;
      if (btn.textContent.startsWith("Baixando")) btn.textContent = label; }, 4000);
  }
}
const EXT_SHA256 = "00a5fa0bfa84bfb9fde892115724f502f5ac1f28ddb093543c8dd744f40252e4";
async function downloadExtension(btn) {
  const label = btn ? btn.textContent : "";
  try {
    if (btn) { btn.disabled = true; btn.textContent = "Baixando a extensão…"; }
    const r = await fetch("downloads/" + EXT_FILE + ".b64", { cache: "no-cache" });
    if (!r.ok) throw new Error("download indisponível (" + r.status + ")");
    const bin = atob((await r.text()).replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = url; a.download = EXT_FILE; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (btn) btn.textContent = "Extensão baixada — siga os passos abaixo";
  } catch (e) {
    if (btn) btn.textContent = "Não baixou. Toque para tentar de novo";
  } finally {
    if (btn) setTimeout(() => { btn.disabled = false; if (btn.textContent.startsWith("Baixando")) btn.textContent = label; }, 4000);
  }
}
function pageApps() {
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Aplicativos</div><h2>Instale no seu aparelho, passo a passo</h2>
    <p>Escolha seu aparelho abaixo e siga os passos, sem pressa. A conta e a
    assinatura são as mesmas do site — quem já assina não paga de novo. E se
    não quiser instalar nada, <b>dá pra assistir direto no navegador</b>, sem
    baixar aplicativo nenhum.</p></div>
    <div class="panel install-browser"><h3>Tem iPhone ou Smart TV? Assista direto no navegador, sem instalar</h3>
    <p>Abra este site no navegador do iPhone ou da Smart TV (mesmo sem Android),
    faça o teste grátis de 1 hora sem cadastro e, depois de assinar, entre com
    sua conta no mesmo navegador. Não precisa baixar aplicativo nenhum —
    instalar é opcional, só pra quem prefere o app na tela inicial.</p>
    <a class="outline" href="#/cliente">Entrar na minha conta</a></div>
    <div class="steps install-grid">
    <article><h3>Celular Android — APK v1.4.1 · 4,0 MB</h3>
    <button class="btn download-top" id="apk-btn">Baixar o APK v1.4.1 · 4,0 MB</button>
    <ol class="install-steps">
      <li>Toque em <b>Baixar o APK</b> logo acima e espere baixar</li>
      <li>Toque no arquivo baixado (<b>MaxFlix-TV-1.4.1.apk</b>)</li>
      <li>Se o Android pedir permissão de “instalar apps desconhecidos”, permita:
      é o aviso normal de aplicativo baixado fora da Play Store</li>
      <li>Abra o app e escolha <b>Celular</b> (tela em pé) na primeira abertura</li>
      <li>Entre com a mesma conta do site e assista</li>
    </ol>
    <p>Quando sair versão nova, o próprio aplicativo avisa e atualiza por dentro,
    sem voltar ao site baixar.</p>
    <details class="tech-details"><summary>Detalhes técnicos</summary><p class="fine">Arquivo MaxFlix-TV-1.4.1.apk · versão 1.4.1 · 4,0 MB · SHA-256: ${APK_SHA256}</p></details></article>
    <article><h3>TV Box / Smart TV Android — mesmo APK v1.4.1 · 4,0 MB</h3>
    <button class="btn download-top" id="apk-btn-tv">Baixar o APK v1.4.1 · 4,0 MB</button>
    <ol class="install-steps">
      <li>Na TV, abra o navegador e entre neste site, na guia <b>Download</b></li>
      <li>Toque em <b>Baixar o APK</b> logo acima e depois toque no arquivo para instalar; permita “instalar apps
      desconhecidos” se a TV pedir (aviso normal fora da loja da TV)</li>
      <li>Se o navegador da TV não baixar, baixe no celular e passe o arquivo
      pra TV por pendrive, depois abra o arquivo na TV</li>
      <li>Abra o app e escolha <b>TV</b> (tela deitada, menu no topo)</li>
      <li>Entre com a mesma conta do site e assista com o controle</li>
    </ol>
    <p>Um APK só serve pro celular e pra TV: quem decide é a escolha
    <b>Celular</b> ou <b>TV</b> na primeira abertura.</p>
    <details class="tech-details"><summary>Detalhes técnicos</summary><p class="fine">Arquivo MaxFlix-TV-1.4.1.apk · versão 1.4.1 · 4,0 MB · SHA-256: ${APK_SHA256}</p></details></article>
    <article><h3>Windows 10/11 (PC) — v${WIN_VERSION} · ${WIN_SIZE}</h3>
    <button class="btn download-top" id="win-btn">Baixar para Windows · ${WIN_SIZE}</button>
    <ol class="install-steps">
      <li>Toque em <b>Baixar para Windows</b> logo acima e espere o instalador baixar</li>
      <li>Abra o arquivo <b>MaxFlix-TV-Setup.exe</b></li>
      <li>Se o Windows mostrar a tela azul de “aplicativo não reconhecido”
      (SmartScreen), não é vírus: é porque o programa ainda não tem assinatura
      digital. Toque em <b>Mais informações</b> e depois em
      <b>Executar assim mesmo</b> pra continuar a instalação</li>
      <li>Conclua a instalação (não pede administrador e não precisa do VLC:
      o player já vai embutido)</li>
      <li>Abra a MaxFlix TV e entre com a mesma conta do site</li>
    </ol>
    <p>Player nativo: toca canal, filme e série direto do computador, igual ao
    APK. Quando sair versão nova, o próprio aplicativo avisa e atualiza por
    dentro, sem voltar ao site baixar.</p>
    <details class="tech-details"><summary>Detalhes técnicos</summary><p class="fine">Instalador MaxFlix-TV-Setup.exe · versão ${WIN_VERSION} · ${WIN_SIZE} · SHA-256: ${WIN_SHA256}</p></details></article>
    <article><h3>Android sem APK (Chrome)</h3>
    <button class="btn download-top" id="install-btn" hidden>Instalar o app</button>
    <ol class="install-steps">
      <li>Toque em <b>Instalar o app</b> logo acima, se o botão aparecer</li>
      <li>Se não aparecer, abra o menu ⋮ do Chrome</li>
      <li>Toque em <b>Instalar aplicativo</b> e confirme</li>
    </ol></article>
    <article><h3>iPhone (Safari)</h3>
    <ol class="install-steps">
      <li>Abra este site no Safari</li>
      <li>Toque em <b>Compartilhar</b></li>
      <li>Toque em <b>Adicionar à Tela de Início</b> e confirme</li>
    </ol></article>
    <article><h3>Computador e TV pelo navegador</h3>
    <p>Sem baixar nada: abra o site no navegador do computador ou da TV e entre
    com sua conta de assinante. Se preferir o aplicativo, os passos do Windows
    e da TV Box estão aqui em cima.</p>
    <a class="outline" href="#/cliente">Entrar na minha conta</a></article></div>
  </section>`;
}
function pageDuvidas() {
  const q = [
    ["O teste é realmente grátis?", "Sim: 1 hora grátis pra conhecer antes de pagar qualquer plano. Depois, a assinatura libera o catálogo do seu plano."],
    ["O plano mensal precisa ser renovado?", "Sim. R$ 9,99 por mês, com renovação manual confirmada por você a cada período."],
    ["Existe desconto nos planos maiores?", "Sim. Trimestral R$ 26,90, semestral R$ 49,90 e anual R$ 89,90 custam menos que meses separados."],
    ["Como pago?", "Pelo Mercado Pago, Pix ou cartão, após cadastro. Pagou no Pix, libera sozinho em instantes, sem mandar comprovante."],
    ["O que acontece quando o acesso vence?", "Novas liberações são bloqueadas e links expiram. Você renova quando quiser, sem cobrança automática escondida."],
    ["Posso revender?", "Sim. No painel do revendedor você define seu preço de venda a partir do preço mínimo de cada plano (mensal a partir de R$ 16,65) e fica com 40% de cada venda pelo seu link; 60% é da MaxFlix. Seu saldo é repassado no Pix todo último dia do mês. Quem compra vira cliente MaxFlix."],
  ];
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Perguntas frequentes</div><h2>Ficou com alguma dúvida?</h2></div>
    <div class="faq">${q.map(([a, b]) => `<details><summary>${a}</summary><p>${b}</p></details>`).join("")}</div></section>`;
}

/* ---------- suporte: Muse responde na hora ---------- */
const SUPPORT_LOCAL = [
  [["preco","valor","plano","quanto custa"], "Os planos são: Mensal R$ 9,99 · Trimestral R$ 26,90 · Semestral R$ 49,90 · Anual R$ 89,90. Renovação manual, sem cobrança automática escondida. Toque em Planos para assinar."],
  [["pix","qr code"], "Escolha o plano, crie a conta e pague com Pix: aparece QR Code e copia-e-cola válidos por 30 minutos. Pagou, libera sozinho na tela, sem comprovante."],
  [["cartao","credito","debito"], "Aceitamos cartão pelo Mercado Pago na tela de pagamento do site. Aprovou, o acesso libera na hora."],
  [["paguei","nao liberou","nao ativou"], "A liberação é automática após a confirmação do Mercado Pago (segundos no Pix). Atualize a Área do cliente. Passou de 10 minutos? Me diga e-mail da conta e horário do pagamento que registro para conferência. Não pague de novo."],
  [["teste","gratis","demonstracao","demo"], "Tem teste grátis de 1 hora sem cadastro: toque em Teste grátis e assista na hora. Cadastro só na hora de assinar."],
  [["senha","login","entrar","esqueci"], "Entre em Área do cliente com e-mail e senha do cadastro. Esqueceu a senha? Use recuperar na tela de entrar, com o mesmo e-mail da assinatura."],
  [["nao toca","travando","tela preta","sem som","indisponivel"], "Teste outro canal (se só um falha, ele pode estar fora do ar e substituímos pelo que funciona). No computador pelo navegador, a guia Download do site tem os aplicativos; dentro do app desktop/APK não precisa baixar nada. Persistindo, me diga canal e aparelho."],
  [["instalar","aplicativo","android","iphone","smart tv"], "No site, na guia Download, tem o app Windows 10/11 com player libmpv (toca igual ao APK no PC), o APK Android+TV (v1.4.1) e também o app instalável: Android (Chrome) menu ⋮ → Instalar aplicativo; iPhone (Safari) Compartilhar → Adicionar à Tela de Início. Computador/TV com navegador: entrar no site com sua conta."],
  [["renovar","venceu","cancelar"], "Sem cobrança automática: venceu, pausa; você renova quando quiser em Planos."],
  [["revend","comissao"], "Na aba Revendedores: você define seu preço a partir do preço mínimo de cada plano (mensal a partir de R$ 16,65) no seu painel e fica com 40% de cada venda pelo seu link, 60% é da MaxFlix; seu saldo é repassado no Pix cadastrado todo último dia do mês. Cliente vira cliente MaxFlix. Cadastro aprovado na hora, sem esperar admin."],
  [["reembolso","estorno"], "Reembolso quem decide é o responsável: me diga e-mail, plano e motivo que deixo registrado para ele avaliar."],
  [["whatsapp","humano","atendente","pessoa","telefone","falar com alguem"], "Para falar com uma pessoa, toque no botão verde Falar no WhatsApp aqui em cima desta página. A mensagem já vai pronta; é só enviar e contar o problema."],
  [["ola","oi","bom dia","boa tarde","boa noite"], "Olá! Sou o Muse, do suporte da MAXFLIX TV. Ajudo com planos, Pix, cartão, teste grátis, login e canal que não toca. Qual a dúvida?"],
  [["obrigado","obrigada","valeu"], "Por nada! Travou em algo, volta aqui. Bom filme!"],
];
function supportLocalAnswer(q) {
  const t = " " + q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") + " ";
  let best = null, score = 0;
  for (const [keys, ans] of SUPPORT_LOCAL) {
    let sc = 0; for (const k of keys) if (t.includes(k)) sc += k.length;
    if (sc > score) { score = sc; best = ans; }
  }
  return score >= 2 ? best : null;
}
function pageSuporte() {
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Suporte</div><h2>Como podemos ajudar?</h2>
    <p>Precisa falar com uma pessoa? Chame no WhatsApp. Para dúvida rápida, o Muse responde aqui na hora — planos, Pix, cartão, teste grátis, login e canal travando.</p></div>
    <div class="support-whatsapp">
      <div><b>Suporte humano no WhatsApp</b>
      <p>Toque no botão: a mensagem já vai pronta. Conte o problema e, se for sobre sua conta, informe o e-mail cadastrado.</p></div>
      <a class="btn whatsapp-btn" href="https://wa.me/5584998427802?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20MaxFlix%20TV%20e%20preciso%20de%20ajuda." target="_blank" rel="noopener">Falar no WhatsApp</a>
    </div>
    <h3 class="support-chat-title">Ou pergunte ao Muse</h3>
    <div class="support-box" id="support-box">
      <div class="support-msgs" id="support-msgs" aria-live="polite">
        <div class="support-msg bot"><b>Muse</b><p>Olá! Qual é a sua dúvida?</p></div>
      </div>
      <div class="support-chips">
        ${["Quanto custa?","Como pago no Pix?","Paguei e não liberou","Teste grátis","Canal travando","Instalar no celular"].map(c =>
          `<button type="button" class="outline small" data-support-chip="${esc(c)}">${esc(c)}</button>`).join("")}
      </div>
      <form id="support-form" class="support-form">
        <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
        <input name="email" type="email" placeholder="Seu e-mail (opcional, p/ retorno)" autocomplete="email">
        <div class="support-row">
          <input name="question" required maxlength="1000" placeholder="Escreva sua dúvida…" autocomplete="off">
          <button class="btn" type="submit">Enviar</button>
        </div>
      </form>
    </div></section>`;
}
function mountSuporte() {
  const msgs = $("#support-msgs"), form = $("#support-form");
  if (!msgs || !form) return;
  const add = (who, text) => {
    const d = document.createElement("div");
    d.className = "support-msg " + who;
    d.innerHTML = `<b>${who === "bot" ? "Muse" : "Você"}</b><p></p>`;
    d.querySelector("p").textContent = text;
    msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight; return d;
  };
  const ask = async (question, email) => {
    add("user", question);
    const typing = add("bot", "…");
    let answer = null;
    try {
      const r = await withTimeout(fn("suporte", { action: "ask", question, email: email || "" }), 6000);
      answer = r?.answer || null;
    } catch { /* função ainda não publicada: responde local */ }
    if (!answer) answer = supportLocalAnswer(question) ||
      "Essa eu não consegui resolver sozinho. Toque no botão Falar no WhatsApp aqui em cima para falar com uma pessoa, ou deixe seu e-mail junto da pergunta que fica registrado para o responsável responder.";
    typing.querySelector("p").textContent = answer;
    msgs.scrollTop = msgs.scrollHeight;
  };
  form.onsubmit = (e) => { e.preventDefault();
    const f = new FormData(form); const q = String(f.get("question") || "").trim();
    if (!q) return; form.reset(); ask(q, String(f.get("email") || "")); };
  document.querySelectorAll("[data-support-chip]").forEach(b =>
    b.onclick = () => ask(b.dataset.supportChip, ""));
}
async function mountSupportAdmin() {
  const box = $("#support-admin-list"); if (!box) return;
  box.innerHTML = '<p class="muted">Carregando chamados…</p>';
  try {
    const r = await fn("suporte", { action: "admin_list" });
    const list = r.tickets || [];
    if (!list.length) { box.innerHTML = '<p class="muted">Nenhum chamado ainda. O Muse responde na aba Suporte e o que ele não resolver aparece aqui.</p>'; return; }
    box.innerHTML = list.map(t => `<article class="support-ticket">
      <p><b>${esc(t.status === "open" ? "🟠 Aberto" : t.status === "auto_answered" ? "🤖 Muse respondeu" : esc(t.status))}</b>
      <small class="muted"> ${esc(t.topic)} · ${esc(new Date(t.created_at).toLocaleString("pt-BR"))}${t.email ? " · " + esc(t.email) : ""}</small></p>
      <p><b>Pergunta:</b> ${esc(t.question)}</p>
      <p class="muted"><b>Muse:</b> ${esc(t.auto_answer)}</p>
      ${t.admin_reply ? `<p><b>Sua resposta:</b> ${esc(t.admin_reply)}</p>` : ""}
      ${t.status === "open" ? `<form data-support-reply="${esc(t.id)}" class="support-row">
        <input name="reply" required maxlength="2000" placeholder="Responder…"><button class="btn small" type="submit">Responder</button></form>` : ""}
    </article>`).join("");
    box.querySelectorAll("[data-support-reply]").forEach(f => f.onsubmit = async (e) => {
      e.preventDefault();
      try { await fn("suporte", { action: "admin_reply", id: f.dataset.supportReply,
        reply: String(new FormData(f).get("reply") || "") });
        toast("Resposta salva."); mountSupportAdmin();
      } catch (err) { toast("Não salvou: " + err.message); } });
  } catch (e) { box.innerHTML = `<p class="muted">Publique a Edge Function suporte e rode a migração de suporte. (${esc(e.message)})</p>`; }
}

function pageRevendedores() {
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Revendedores</div><h2>Guia do vendedor: venda e tire seu lucro</h2>
    <p>Você recebe um link próprio e define seu preço de venda a partir do preço mínimo de cada plano.
    De cada venda, 40% é seu e 60% é da MaxFlix, com repasse para o Pix cadastrado todo último dia do mês. Quem compra pelo seu link
    vira <b>cliente MaxFlix</b> — conta e assinatura no nome dele, sem você precisar guardar senha de ninguém.</p></div>
    ${resellerGuideTable()}
    <div class="steps" style="margin-top:26px">
    <article><span class="step-icon">01</span><h3>Cadastre-se</h3><p>Escolha seu código e sua chave Pix. Cadastro aprovado na hora: seu link já vale.</p></article>
    <article><span class="step-icon">02</span><h3>Defina seu preço e divulgue</h3><p>No seu painel você coloca o preço que quiser a partir do preço mínimo de cada plano. Seu link fica assim: site/?ref=seucodigo e o cliente paga o seu preço.</p></article>
    <article><span class="step-icon">03</span><h3>Receba seus 40%</h3><p>Cada venda aprovada pelo seu link registra 40% do valor como seu saldo a receber (60% é da MaxFlix); repasse no Pix todo último dia do mês.</p></article></div>
    <p class="center" style="margin-top:30px"><button class="btn" id="btn-reseller-page">Quero ser revendedor</button>
    <a class="outline" href="#/revendedor">Abrir painel do revendedor</a></p></section>`;
}
function pageCheckout(params) {
  const p = planById(params.get("plano") || "mensal") || FALLBACK_PLANS[0];
  const price = chargePrice(p);
  const save = (viaReseller() ? resellerPrice(FALLBACK_PLANS[0]) : 999) * p.duration_months - price;
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Checkout</div><h2>Finalizar assinatura</h2>
    <p>🔒 Pagamento pelo Mercado Pago. Pagou no Pix, libera sozinho em instantes, sem mandar comprovante. Renovação manual, sem cobrança automática. Quer ver antes? Teste 1 hora grátis, sem cadastro. Se travar, <a href="https://wa.me/5584998427802?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20MaxFlix%20TV%20e%20preciso%20de%20ajuda." target="_blank" rel="noopener">fale no WhatsApp</a> ou <a href="#/suporte">com o suporte do site</a> · <a href="#/termos">Termos de uso</a> · <a href="#/cancelamento">Cancelamento e reembolso</a></p></div>
    <div class="checkout-grid">
    <div class="panel"><h3>Como você quer pagar?</h3>
      ${user ? `<p>Conta: <b>${esc(profile?.name || user.email)}</b><br><span class="muted">${esc(user.email)}</span></p>
        <div class="pay-methods" role="tablist">
          <button class="pay-method active" data-method="pix" aria-pressed="true">⚡ Pix · mais usado<br><small>Já selecionado · liberação automática</small></button>
          <button class="pay-method" data-method="card" aria-pressed="false">💳 Cartão<br><small>Sem sair do site</small></button>
        </div>
        <button class="btn" id="pay-btn" style="width:100%">Gerar Pix · ${money(price)}</button>
        <form id="card-form" hidden style="display:none">
          <label>Número do cartão<div id="card-number" class="card-field"></div></label>
          <label>Validade<div id="card-expiration" class="card-field"></div></label>
          <label>Código de segurança<div id="card-security" class="card-field"></div></label>
          <label>Nome no cartão<input id="cardholder-name" autocomplete="cc-name"></label>
          <select id="cardholder-doc-type" hidden><option value="CPF">CPF</option></select><label>CPF<input id="cardholder-doc" inputmode="numeric" autocomplete="off"></label>
          <label>Parcelas<select id="card-installments"></select></label>
          <button class="btn" id="card-pay" style="width:100%">Pagar com cartão · ${money(price)}</button>
        </form>
        <div id="pix-box" hidden>
          <img id="pix-qr" alt="QR Code Pix" width="220" height="220">
          <label>Pix copia e cola<textarea id="pix-code" rows="3" readonly></textarea></label>
          <button class="outline" id="pix-copy" type="button">Copiar código Pix</button>
          <p class="fine" id="pix-expires"></p>
        </div>
        <div id="pay-status" class="pay-status" hidden></div>
        ${viaReseller() ? '<p class="fine">Compra pelo link do revendedor <b>' + esc(refCode()) + '</b>: você vira cliente MaxFlix, com conta e assinatura no seu nome.</p>' : ""}<p class="fine">Renovação manual, sem cobrança automática escondida. Pix e cartão conforme disponibilidade da conta Mercado Pago.</p>`
      : `<p class="muted">Crie sua conta ou entre para continuar. Seu plano escolhido fica guardado.</p>
        <button class="btn" id="checkout-signup" style="width:100%">Criar conta e continuar</button>
        <button class="outline" id="checkout-login" style="width:100%;margin-top:10px">Já tenho conta</button>`}
    </div>
    <div class="panel"><h3>Resumo</h3>
      <div class="summary-row"><span>Plano</span><b>${esc(p.name)}</b></div>
      <div class="summary-row"><span>Período de acesso</span><b>${p.duration_months} ${p.duration_months > 1 ? "meses" : "mês"}</b></div>
      <div class="summary-row" style="border:0"><span>Valor total</span><b style="font-size:24px">${money(price)}</b></div>
      <details class="more-options"><summary>Mais opções</summary>
      <div class="summary-row"><span>Equivalente por mês</span><b>${money(Math.round(price / p.duration_months))}</b></div>
      ${save > 0 ? `<div class="summary-row"><span>Economia vs. mensal</span><b class="ok">${money(save)}</b></div>` : ""}
      <div class="summary-row"><span>Renovação</span><b>Manual</b></div>
      <p class="fine">Trocar de plano: <a href="#/planos" style="color:var(--red2);font-weight:700">ver todos os planos</a></p></details>
    </div></div></section>`;
}
function mountCheckout(params) {
  if (hasActiveAccess()) {
    toast("✅ " + accessLabel() + ". Nada a pagar.");
    location.hash = "#/tv"; return; }
  const p = planById(params.get("plano") || "mensal") || FALLBACK_PLANS[0];
  const price = chargePrice(p);
  let method = "pix";
  document.querySelectorAll("[data-method]").forEach(b => b.onclick = () => {
    method = b.dataset.method;
    document.querySelectorAll("[data-method]").forEach(x => x.classList.toggle("active", x === b));
    const pay = $("#pay-btn");
    if (pay) pay.textContent = (method === "pix" ? "Gerar Pix · " : "Pagar com cartão · ") + money(price);
  });
  const pay = $("#pay-btn"); if (pay) pay.onclick = () => checkout(p.id, method);
  let cardForm = null;
  document.querySelectorAll("[data-method]").forEach(b => b.addEventListener("click", async () => {
    const isCard = b.dataset.method === "card";
    const cf=$("#card-form"); cf.hidden=!isCard; cf.style.display=isCard?"grid":"none"; if (pay) pay.hidden = isCard;
    if (!isCard || cardForm) return;
    try {
      setPayStatus("Carregando pagamento seguro…", "wait");
      const cfg = await fn("criar-checkout", { method: "card_config" });
      if (!window.MercadoPago) await new Promise((ok, bad) => {
        const sc = document.createElement("script");
        sc.src = "https://sdk.mercadopago.com/js/v2"; sc.onload = ok; sc.onerror = bad;
        document.head.appendChild(sc);
      });
      const mp = new window.MercadoPago(cfg.public_key, { locale: "pt-BR" });
      cardForm = mp.cardForm({
        amount: String(price / 100), iframe: true,
        form: { id: "card-form", cardNumber: { id: "card-number", placeholder: "0000 0000 0000 0000" },
          expirationDate: { id: "card-expiration", placeholder: "MM/AA" },
          securityCode: { id: "card-security", placeholder: "CVV" },
          cardholderName: { id: "cardholder-name" },
          identificationType: { id: "cardholder-doc-type" },
          identificationNumber: { id: "cardholder-doc" },
          installments: { id: "card-installments" } },
        callbacks: {
          onFormMounted: err => { if (err) setPayStatus("Não carregou o cartão. Atualize e tente de novo.", "bad");
            else setPayStatus("Preencha o cartão. Os dados vão direto ao Mercado Pago.", "wait"); },
          onSubmit: event => { event.preventDefault();
            const d = cardForm.getCardFormData();
            checkout(p.id, "card", { card_token: d.token,
              payment_method_id: d.paymentMethodId, installments: Number(d.installments) || 1 }); },
          onFetching: () => {},
        },
      });
    } catch (e) { setPayStatus("Cartão em ativação: falta a chave pública do Mercado Pago.", "bad"); }
  }));
  const copy = $("#pix-copy"); if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText($("#pix-code").value); toast("Código Pix copiado."); }
    catch { $("#pix-code").select(); toast("Selecione e copie o código Pix."); } };
  const su = $("#checkout-signup"); if (su) su.onclick = () => openAccount("signup");
  const li = $("#checkout-login"); if (li) li.onclick = () => openAccount("login");
  if (params.get("pagamento") === "falhou")
    setPayStatus("<b>Pagamento não concluído.</b> Nenhuma cobrança foi confirmada; tente de novo.", "bad");
  const pendingOrder = localStorage.getItem("maxflix_pending_order");
  if (user && pendingOrder) pollPayment(pendingOrder);
}

/* ---------- admin: canais premium (fornecedor licenciado) ---------- */
let adminChannels = [], adminPlansByChannel = {}, adminPermsByChannel = {};
async function loadAdminChannels(onProgress = null) {
  // Tudo em paralelo e só as colunas usadas: antes eram 3 idas
  // sequenciais ao banco (canais -> planos -> permissões, select *).
  const [main, mp, perm] = await Promise.all([
    // Só canais e só colunas com grant de leitura: license_note e
    // check_error NÃO têm grant (de propósito) e pedir as duas derrubava
    // a consulta principal; o fallback antigo, sem filtro de kind e
    // ordenando os ~21 mil itens, estourava o statement timeout e a
    // tela mostrava só o erro (30/12 20:30). light = ordem por id,
    // sem count exact, paginas em sequencia (ver fetchAllMaterials).
    fetchAllMaterials(
      "id,name,group_name,logo_url,enabled,epg_id,tvg_id,category,kind," +
      "provider,demo_enabled,demo_seconds,access_level,import_status,block_reason",
      { kind: "channel", light: true, onProgress }),
    supa.from("material_plans").select("material_id,plan_id")
      .then(r => r.data || [], () => []),
    supa.from("material_permissions").select("material_id,user_id")
      .then(r => r.data || [], () => []),
  ]);
  let { data, error } = main;
  // Fallback mantém o filtro de canais: sem ele voltava a varrer filme/
  // série junto e o timeout voltava junto.
  if (error) ({ data, error } = await fetchAllMaterials(
    "id,name,group_name,logo_url,enabled,category,kind,provider," +
    "demo_enabled,demo_seconds,access_level,import_status",
    { kind: "channel", light: true, onProgress }));
  if (error) throw error;
  // Admin vê TODOS os canais cadastrados, qualquer status (sem dedupe:
  // reserva/duplicado também aparece p/ gerenciar). Leitura veio por id
  // (rápido); a ordem de exibição categoria/nome é feita aqui.
  adminChannels = (data || []).map(normalizeChannel)
    .sort((a, b) => (a.category || "").localeCompare(b.category || "", "pt-BR")
      || (a.name || "").localeCompare(b.name || "", "pt-BR"));
  adminChannels.forEach(i => i._search =
    (i.name + " " + i.category + " " + (i.provider || "")).toLowerCase());
  adminPlansByChannel = {}; adminPermsByChannel = {};
  mp.forEach(r => { (adminPlansByChannel[r.material_id] ??= []).push(r.plan_id); });
  perm.forEach(r => { (adminPermsByChannel[r.material_id] ??= []).push(r); });
  return adminChannels;
}
const EPG_BRASIL_URL = "https://raw.githubusercontent.com/limaalef/BrazilTVEPG/main/claro.xml";
const normEpgKey = (v) => String(v||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .replace(/\b(hd|fhd|uhd|4k|sd|720p|1080p|2160p|h265|hevc|backup|alternativo|br|brazil|brasil)\b/g,"").replace(/[^a-z0-9]+/g," ").trim();
function parseXmltv(text) {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  const parseDate = (v) => {
    const m = String(v || "").match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4})?/);
    if (!m) return null;
    const tz = m[7] ? m[7].slice(0, 3) + ":" + m[7].slice(3) : "Z";
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${tz}`);
    return isNaN(d) ? null : d.toISOString();
  };
  return [...doc.querySelectorAll("programme")].map(p => ({
    epg_id: p.getAttribute("channel") || "",
    title: p.querySelector("title")?.textContent?.trim() || "Programa",
    description: (p.querySelector("desc")?.textContent || "").trim().slice(0, 500),
    starts_at: parseDate(p.getAttribute("start")),
    ends_at: parseDate(p.getAttribute("stop")),
  })).filter(p => p.epg_id && p.starts_at && p.ends_at && p.ends_at > p.starts_at
      && new Date(p.ends_at) > new Date(Date.now() - 2*3600e3))
    .sort((a,b) => a.starts_at.localeCompare(b.starts_at)).slice(0, 30000);
}
async function mountImportAdmin(container) {
  let report = null, items = [];
  try {
    const { data: reports } = await supa.from("import_reports")
      .select("*").order("created_at", { ascending: false }).limit(1);
    report = reports?.[0] || null;
    if (report) {
      const { data } = await supa.from("import_items")
        .select("id,name,category,logo_url,status,reason,material_id,group_name,url,tvg_id,epg_id,kind")
        .eq("report_id", report.id).order("status").order("name").limit(10000);
      items = data || [];
    }
  } catch { /* migração relatório ainda não rodada */ }
  if (!report) {
    try { report = JSON.parse(localStorage.getItem("maxflix_last_import_report") || "null"); } catch {}
    items = (report?.items || []).map((i, ix) => ({ id: "local-" + ix, ...i }));
  }
  if (!report) { container.innerHTML = `<h4>Relatório de importação</h4>
    <p class="muted">Nenhuma importação registrada ainda. Importe uma lista M3U/M3U8 e o relatório completo aparece aqui: encontrados, importados, excluídos, duplicados, incompatíveis, indisponíveis e pendentes de autorização, cada um com motivo.</p>`; return; }
  const pendingItems = items.filter(i => i.status === "pending_authorization");
  container.innerHTML = `<h4>Relatório de importação — transparência total</h4>
    <p class="muted">${esc(report.filename || "lista")} ${report.provider ? "· " + esc(report.provider) : ""}${report.created_at ? " · " + new Date(report.created_at).toLocaleString("pt-BR") : ""}</p>
    ${outdatedHttpBanner(items)}
    ${pendingItems.length ? `<div class="panel" style="margin:12px 0">
      <h4>Direitos de distribuição — ${pendingItems.length} pendente(s)${report.provider ? " de " + esc(report.provider) : ""}</h4>
      <p class="muted">Os canais já estão cadastrados tecnicamente (categorias e EPG andam), mas invisíveis ao cliente. Uma licença por fornecedor libera todos os pendentes dele de uma vez — sem pedir canal por canal.</p>
      <label>Licença já cadastrada (reutilizar)<select id="imp-license-reuse">
        <option value="">Nova nota de licença…</option></select></label>
      <label>Nota de licença do fornecedor<input id="imp-license-note" maxlength="500"
        placeholder="Ex.: licença comercial nº ... (opcional — vale p/ todo o fornecedor)"></label>
      <p class="channel-actions"><button class="btn small" id="imp-approve-all">
        Aprovar licença e publicar pendentes do fornecedor</button></p>
    </div>` : ""}
    <div class="dash" style="margin:12px 0">
      <div class="stat"><small>Encontrados</small><b>${report.found}</b></div>
      <div class="stat"><small>Adicionados</small><b class="ok">${report.added ?? report.imported}</b></div>
      <div class="stat"><small>Atualizados</small><b>${report.updated ?? items.filter(i => i.status === "updated").length}</b></div>
      <div class="stat"><small>Ignorados</small><b class="bad">${report.ignored ?? report.excluded}</b></div>
      <div class="stat"><small>Duplicados</small><b>${report.duplicates || 0}</b></div>
      <div class="stat"><small>Incompatíveis</small><b>${report.incompatible || 0}</b></div>
      <div class="stat"><small>Indisponíveis</small><b>${items.filter(i => i.status === "unavailable").length}</b></div>
      <div class="stat"><small>Pendentes autorização</small><b>${items.filter(i => i.status === "pending_authorization").length}</b></div>
    </div>
    <div class="searchbar"><input id="imp-admin-search" placeholder="Buscar nome, categoria, motivo...">
      <select id="imp-admin-filter" style="width:auto"><option value="">Todos os status</option>
      ${Object.entries(IMPORT_STATUS).map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}
      </select></div>
    <div id="imp-admin-list" class="import-list"></div>`;
  const listEl = container.querySelector("#imp-admin-list");
  const draw = () => {
    const q = (container.querySelector("#imp-admin-search").value || "").toLowerCase();
    const f = container.querySelector("#imp-admin-filter").value;
    const list = items.filter(i => (!f || i.status === f) &&
      (i._search ??= (i.name + " " + i.category + " " + i.reason).toLowerCase())
        .includes(q)).slice(0, 200);
    listEl.innerHTML = list.map(i => `<article class="import-item">
      <div class="channel-logo small-logo">${i.logo_url
        ? `<img src="${esc(i.logo_url)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
        : `<span>${esc((i.name || "C")[0])}</span>`}</div>
      <div style="flex:1"><b>${esc(i.name)}</b>
        <span class="status-tag st-${esc(i.status)}">${esc(IMPORT_STATUS[i.status] || i.status)}</span>
        <br><small class="muted">${esc(i.category)}</small>
        <br><small>${esc(i.reason)}</small>
        ${String(i.id).startsWith("local-") ? "" : `<p class="channel-actions">
          ${i.status === "pending_authorization"
            ? `<button class="btn small" data-imp-approve="${esc(i.id)}">Regularizar autorização e liberar</button>` : ""}
        </p>`}
      </div></article>`).join("") || "<p class='muted'>Nada neste filtro.</p>";
    listEl.querySelectorAll("[data-imp-approve]").forEach(b => b.onclick = async () => {
      const item = items.find(x => x.id === b.dataset.impApprove); if (!item) return;
      const note = prompt("Autorização do fornecedor (nota opcional; a mesma vale p/ todos os canais dele):", "") ?? "";
      // Pendente já está cadastrado em materials: regularizar é UPDATE
      // pelo id (insert novo bateria em materials_url_unique). Insert só
      // p/ item legado, de relatório antigo sem material_id.
      const patch = { enabled: true, access_level: "subscriber",
        import_status: "imported", block_reason: null,
        rights_verified_at: new Date().toISOString(), license_note: note.trim() };
      // Cadastra a autorização do fornecedor: próximos canais dele
      // já entram publicados, sem pedir nota de novo.
      if (report.provider) supa.rpc("admin_set_provider_license",
        { p_provider: report.provider, p_license_note: note.trim() }).catch(() => {});
      let matId = item.material_id || null, error = null;
      if (matId) ({ error } = await supa.from("materials").update(patch).eq("id", matId));
      else {
        const r = await supa.from("materials").insert({
          name: item.name, group_name: item.group_name, logo_url: item.logo_url,
          url: item.url, tvg_id: item.tvg_id, epg_id: item.epg_id,
          category: item.category, kind: item.kind,
          provider: report.provider || "", ...patch }).select("id").single();
        error = r.error; matId = r.data?.id || null;
      }
      if (error) return toast("Falha ao liberar: " + error.message);
      await supa.from("import_items").update({ status: "imported", material_id: matId,
        reason: "Autorização regularizada pelo admin: " + note.trim(),
        updated_at: new Date().toISOString() }).eq("id", item.id);
      catalog = []; toast("Canal regularizado e liberado para assinantes.");
      mountAdminChannels(); });
  };
  const reuseSel = container.querySelector("#imp-license-reuse");
  if (reuseSel) {
    reuseSel.onchange = () => {
      const opt = reuseSel.selectedOptions[0];
      if (opt?.value) container.querySelector("#imp-license-note").value = opt.dataset.note || "";
    };
    supa.rpc("admin_license_notes").then(({ data, error }) => {
      if (error || !Array.isArray(data)) return;
      data.forEach(r => {
        const note = String(r.license_note || "").trim(); if (!note) return;
        const provider = String(r.provider || "").trim();
        const opt = document.createElement("option");
        opt.value = provider + "\u0000" + note;
        opt.dataset.provider = provider; opt.dataset.note = note;
        opt.textContent = `${provider || "Sem fornecedor"} — ${note}` +
          (r.channels ? ` (${r.channels} ${r.channels === 1 ? "canal" : "canais"})` : "");
        reuseSel.appendChild(opt);
        // Licença do mesmo fornecedor do relatório já vem sugerida.
        if (report.provider && provider.toLowerCase() ===
            String(report.provider).trim().toLowerCase() && !reuseSel.value) {
          reuseSel.value = opt.value; reuseSel.onchange();
        }
      });
    }).catch(() => {});
    container.querySelector("#imp-approve-all").onclick = async (ev) => {
      const note = container.querySelector("#imp-license-note").value.trim();
      const opt = reuseSel.selectedOptions[0];
      if (opt?.value && opt.dataset.provider && report.provider &&
          opt.dataset.provider.trim().toLowerCase() !==
            String(report.provider).trim().toLowerCase())
        return toast("A licença reutilizada é de outro fornecedor. Use a licença deste fornecedor ou uma nova nota.");
      ev.target.disabled = true;
      const { data: n, error } = await supa.rpc("admin_approve_pending",
        { p_provider: report.provider || "", p_license_note: note });
      if (error) { ev.target.disabled = false;
        return toast("Falha ao aprovar (rode a migração pendentes_autorizacao): " + error.message); }
      catalog = [];
      toast(n ? `${n} canal(is) publicado(s) com a licença do fornecedor.`
        : "Nenhum pendente deste fornecedor foi publicado — confira o fornecedor cadastrado na importação.");
      mountAdminChannels();
    };
  }
  container.querySelector("#imp-admin-search").oninput = debounce(draw);
  container.querySelector("#imp-admin-filter").onchange = draw;
  draw();
}

async function mountAdminChannels() {
  const box = $("#admin-channels"); if (!box) return;
  box.innerHTML = "<p class='muted'>Carregando canais…</p>";
  try {
    await loadAdminChannels((n) => {
      box.innerHTML = `<p class='muted'>Carregando canais… ${n} lidos</p>`;
    });
  } catch (e) {
    box.innerHTML = `<p class="muted">Não consegui ler os canais: ${esc(e.message)}</p>
      <p><button class="btn small" id="admin-channels-retry">Tentar de novo</button></p>`;
    const retry = $("#admin-channels-retry");
    if (retry) retry.onclick = () => mountAdminChannels();
    return;
  }
  const stats = {
    total: adminChannels.length,
    demo: adminChannels.filter(i => i.demo_enabled).length,
    pending: adminChannels.filter(i => i.import_status === "pending_authorization").length,
    cats: new Set(adminChannels.map(i => i.category)).size,
  };
  // Invisíveis = pendentes de autorização. Agrupados por fornecedor
  // p/ o admin tirar do invisível e ativar todos (ou só os de um
  // fornecedor) direto aqui, sem caçar o relatório de importação.
  const pendingByProvider = [...adminChannels
    .filter(i => i.import_status === "pending_authorization")
    .reduce((m, i) => m.set(i.provider || "", (m.get(i.provider || "") || 0) + 1),
      new Map())].sort((a, b) => b[1] - a[1]);
  // Adultos da lista importada (30/12: 568 em Adultos/XXX +18/OnlyFans/
  // Privacy, todos availability=unknown, nenhum marcado inválido).
  // Limpeza pedida por ele: testar cada um e remover só o que não
  // funciona — quem responder fica. Grupo/categoria decide, não o nome
  // sozinho (evita apagar canal comum com nome parecido).
  const adultChannels = adminChannels.filter(i => i.kind === "channel" &&
    /(adultos?|xxx|\+18|onlyfans|privacy)/i
      .test((i.group_name || "") + " " + (i.category || "")));
  box.innerHTML = `
    <div class="dash" style="margin:14px 0">
      <div class="stat"><small>Canais</small><b>${stats.total}</b></div>
      <div class="stat"><small>Categorias</small><b>${stats.cats}</b></div>
      <div class="stat"><small>Com demo</small><b>${stats.demo}</b></div>
      <div class="stat"><small>Pendentes autorização</small><b>${stats.pending}</b></div>
    </div>
    <div class="panel" style="margin:12px 0" id="activate-pending-panel">
      <h4>👁 Canais invisíveis (pendentes de autorização): ${stats.pending}</h4>
      ${stats.pending ? `<p class="muted">Estão cadastrados, mas o cliente não vê. Tirar do invisível
        ativa e publica na grade (canal offline só aparece quando voltar a responder).
        Ao ativar, você confirma que tem autorização comercial para distribuir esses canais —
        fica registrado e a autorização do fornecedor vale para as próximas listas dele.</p>
      <label>Nota de licença (opcional)<input id="activate-pending-note" maxlength="500"
        placeholder="Ex.: MAXFLIX-2026-0001"></label>
      <p class="channel-actions">
        <button class="btn small" id="activate-pending-all">
          👁 Tirar do invisível e ativar TODOS (${stats.pending})</button>
        ${pendingByProvider.map(([provider, n]) => `<button class="outline small"
          data-activate-provider="${esc(provider)}">Ativar os ${n} de ${esc(provider || "sem fornecedor")}</button>`).join("")}
      </p>`
      : `<p class="muted">Nenhum canal invisível agora — todos os cadastrados estão ativos na grade.
        Se importar lista sem confirmar direitos, os pendentes aparecem aqui para ativar.</p>`}
    </div>
    ${adultChannels.length ? `<div class="panel" style="margin:12px 0" id="adult-cleanup-panel">
      <h4>🔞 Canais adultos cadastrados: ${adultChannels.length}</h4>
      <p class="muted">Testa a transmissão de cada canal adulto duas vezes e
        <b>remove só os inválidos</b> (sem resposta nas duas). Quem funcionar fica.</p>
      <p class="channel-actions">
        <button class="outline small danger" id="remove-invalid-adult">
          🗑 Remover adultos inválidos (${adultChannels.length} p/ testar)</button>
        <span class="muted" id="adult-cleanup-status"></span>
      </p>
    </div>` : ""}
    <form id="channels-config-form" class="inline-form">
      <label>Demo padrão (segundos)<input name="demo_seconds" type="number" min="10" max="3600" value="${DEMO_SECONDS}"></label>
      <button class="outline small">Salvar demo padrão</button></form>
    <h4>Guia de programação (EPG XMLTV)</h4>
    <form id="epg-form">
      <label>URL do EPG XMLTV (padrão: Brasil)<input name="epg_url" type="url" value="https://raw.githubusercontent.com/limaalef/BrazilTVEPG/main/claro.xml"></label>
      <label>Ou arquivo .xml<input type="file" name="epg_file" accept=".xml"></label>
      <button class="btn small" style="margin-top:10px">Importar EPG</button>
      <span class="muted" id="epg-status"></span></form>
    <div class="searchbar" style="margin-top:20px">
      <input id="admin-channel-search" placeholder="Buscar canal, categoria, provedor...">
      <select id="admin-channel-filter" style="width:auto">
        <option value="">Todos</option><option value="demo">Com demo</option>
        <option value="disabled">Desativados</option>
        <option value="pending">Pendentes de autorização</option></select></div>
    <div id="admin-channel-list"></div><div id="import-admin" style="margin-top:28px"></div>`;
  const listEl = $("#admin-channel-list");
  // Desenha 60 formulários por vez: desenhar TODOS (milhares, cada um
  // com ~30 campos) era o que deixava o admin pesado/travando.
  let adminShown = 60;
  const draw = () => {
    const q = ($("#admin-channel-search").value || "").toLowerCase();
    const f = $("#admin-channel-filter").value;
    const all = adminChannels.filter(i =>
      (!f || (f === "demo" ? i.demo_enabled : f === "disabled" ? !i.enabled
        : i.import_status === "pending_authorization")) &&
      (i._search || "").includes(q));
    const list = all.slice(0, adminShown);
    listEl.innerHTML = (all.length > list.length
      ? `<p class="muted">Mostrando ${list.length} de ${all.length} canais — busque pelo nome ou
         <button class="text-btn" data-admin-more>mostrar mais</button></p>` : "")
      + list.map(i => {
      const plansSel = adminPlansByChannel[i.id] || [];
      const perms = adminPermsByChannel[i.id] || [];
      return `<article class="admin-channel" data-row="${esc(i.id)}">
      <div class="channel-logo small-logo">${i.logo_url
        ? `<img src="${esc(i.logo_url)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
        : `<span>${esc((i.name || "C")[0])}</span>`}</div>
      <div class="admin-channel-main">
        <div class="admin-channel-head"><b>${esc(i.name)}</b>
          ${i.import_status === "pending_authorization"
            ? `<span class="status-tag st-pending_authorization">Pendente de autorização — invisível ao cliente</span>` : ""}</div>
        <div class="admin-channel-fields">
          <label>Nome<input data-f="name" value="${esc(i.name)}"></label>
          <label>Categoria<input data-f="category" value="${esc(i.category)}" list="channel-cats"></label>
          <label>Logo URL<input data-f="logo_url" value="${esc(i.logo_url || "")}"></label>
          <label>EPG ID<input data-f="epg_id" value="${esc(i.epg_id || i.tvg_id || "")}"></label>
          <label>Acesso<select data-f="access_level">
            ${[["subscriber","Assinante"],["free","Grátis"],["admin","Só admin"],["disabled","Bloqueado"]]
              .map(([v, l]) => `<option value="${v}" ${i.access_level === v ? "selected" : ""}>${l}</option>`).join("")}
          </select></label>
          <label>Demo (segundos)<input data-f="demo_seconds" type="number" min="10" max="3600" value="${i.demo_seconds}"></label>
        </div>
        <label class="check"><input type="checkbox" data-f="enabled" ${i.enabled ? "checked" : ""}> Canal ativo na grade</label>
        <label class="check"><input type="checkbox" data-f="demo_enabled" ${i.demo_enabled ? "checked" : ""}> Demonstração gratuita deste canal</label>
        <fieldset class="plan-perms"><legend>Planos que acessam (nenhum marcado = todos os pagos)</legend>
          ${FALLBACK_PLANS.map(p => `<label class="check"><input type="checkbox" data-plan="${p.id}" ${plansSel.includes(p.id) ? "checked" : ""}> ${esc(p.name)}</label>`).join("")}
        </fieldset>
        <div class="perm-row">
          <input data-perm-email placeholder="E-mail do cliente p/ liberar só este canal">
          <button class="outline small" data-perm-add>Liberar para este e-mail</button>
          ${perms.map(p => `<span class="genre-tag">${esc(p.user_id.slice(0, 8))}…
            <button class="text-btn" data-perm-remove="${esc(p.user_id)}">remover</button></span>`).join("")}
        </div>
        <p class="channel-actions">
          ${i.import_status === "pending_authorization"
            ? `<button class="btn small" data-activate-one>👁 Tirar do invisível e ativar</button>` : ""}
          <button class="btn small" data-save>Salvar canal</button>
          <button class="outline small" data-play>▶ Testar</button>
          <button class="outline small danger" data-delete>Excluir</button>
        </p>
      </div></article>`; }).join("")
      || "<p class='muted'>Nenhum canal. Importe a lista M3U/M3U8 do fornecedor autorizado na aba Colocar lista M3U.</p>";
    const moreBtn = listEl.querySelector("[data-admin-more]");
    if (moreBtn) moreBtn.onclick = () => { adminShown += 120; draw(); };
    listEl.querySelectorAll("[data-row]").forEach(row => {
      const id = row.dataset.row;
      const activateOne = row.querySelector("[data-activate-one]");
      if (activateOne) activateOne.onclick = async () => {
        const chan = adminChannels.find(x => x.id === id);
        if (!confirm(`Tirar "${chan?.name || "este canal"}" do invisível e ativar?\n\n` +
          "Ao confirmar, você declara que tem autorização comercial para " +
          "distribuir este canal.")) return;
        activateOne.disabled = true;
        const note = ($("#activate-pending-note")?.value || "").trim();
        const { error } = await supa.from("materials").update({
          enabled: true, import_status: "imported", block_reason: null,
          access_level: chan?.access_level === "disabled" ? "subscriber"
            : (chan?.access_level || "subscriber"),
          rights_verified_at: new Date().toISOString(),
          ...(note ? { license_note: note } : {}),
          updated_at: new Date().toISOString() }).eq("id", id);
        if (error) { activateOne.disabled = false;
          return toast("Falha ao ativar: " + error.message); }
        await supa.from("import_items").update({ status: "imported",
          reason: "Admin tirou do invisível e ativou este canal.",
          updated_at: new Date().toISOString() })
          .eq("material_id", id).eq("status", "pending_authorization");
        catalog = []; toast("👁 Canal tirado do invisível e ativado na grade.");
        mountAdminChannels();
      };
      row.querySelector("[data-save]").onclick = async () => {
        const get = (f) => row.querySelector(`[data-f="${f}"]`);
        const chan = adminChannels.find(x => x.id === id);
        if (chan?.import_status === "pending_authorization" && get("enabled").checked)
          return toast("Canal invisível (pendente de autorização): use o botão 👁 Tirar do invisível e ativar — neste canal ou no painel no topo, para todos de uma vez.");
        const patch = { name: get("name").value.trim(), category: get("category").value.trim(),
          group_name: get("category").value.trim(), logo_url: get("logo_url").value.trim() || null,
          epg_id: get("epg_id").value.trim() || null, access_level: get("access_level").value,
          demo_seconds: Math.min(3600, Math.max(10, Number(get("demo_seconds").value) || 60)),
          enabled: get("enabled").checked, demo_enabled: get("demo_enabled").checked,
          updated_at: new Date().toISOString() };
        let { error } = await supa.from("materials").update(patch).eq("id", id);
        if (error) { // banco sem migração: salva o básico
          ({ error } = await supa.from("materials")
            .update({ name: patch.name, group_name: patch.group_name,
              logo_url: patch.logo_url, enabled: patch.enabled }).eq("id", id)); }
        if (error) return toast("Falha ao salvar: " + error.message);
        try {
          await supa.from("material_plans").delete().eq("material_id", id);
          const sel = [...row.querySelectorAll("[data-plan]:checked")].map(x => x.dataset.plan);
          if (sel.length) await supa.from("material_plans")
            .insert(sel.map(plan_id => ({ material_id: id, plan_id })));
        } catch { /* planos exigem a migração */ }
        catalog = []; toast("Canal salvo."); mountAdminChannels();
      };
      row.querySelector("[data-play]").onclick = () => playItem(id);
      row.querySelector("[data-delete]").onclick = async () => {
        if (!confirm("Excluir este canal da grade?")) return;
        const { error } = await supa.from("materials").delete().eq("id", id);
        if (error) return toast("Falha ao excluir: " + error.message);
        catalog = []; toast("Canal excluído."); mountAdminChannels(); };
      row.querySelector("[data-perm-add]").onclick = async () => {
        const email = row.querySelector("[data-perm-email]").value.trim();
        if (!email) return toast("Digite o e-mail do cliente.");
        const { data, error } = await supa.rpc("admin_user_by_email", { p_email: email });
        const found = Array.isArray(data) ? data[0] : data;
        if (error || !found?.id)
          return toast("Cliente não encontrado (ele precisa ter conta). Rode a migração canais premium se ainda não rodou.");
        const { error: e2 } = await supa.from("material_permissions")
          .upsert({ material_id: id, user_id: found.id, granted_by: user.id },
            { onConflict: "material_id,user_id" });
        if (e2) return toast("Falha na permissão: " + e2.message);
        toast("Canal liberado para " + email + "."); mountAdminChannels(); };
      row.querySelectorAll("[data-perm-remove]").forEach(b => b.onclick = async () => {
        await supa.from("material_permissions").delete()
          .eq("material_id", id).eq("user_id", b.dataset.permRemove);
        toast("Permissão removida."); mountAdminChannels(); });
    });
  };
  $("#admin-channel-search").oninput = debounce(() => { adminShown = 60; draw(); });
  $("#admin-channel-filter").onchange = () => { adminShown = 60; draw(); };
  draw();
  // Tirar do invisível e ativar: todos ou só os de um fornecedor.
  const activatePending = async (provider, btn) => {
    const alvo = provider === null ? `TODOS os ${stats.pending} canais invisíveis`
      : `os canais invisíveis de ${provider || "sem fornecedor"}`;
    if (!confirm(`Tirar do invisível e ativar ${alvo}?\n\n` +
      "Ao confirmar, você declara que tem autorização comercial para " +
      "distribuir esses canais. Isso fica registrado no painel."))
      return;
    if (btn) btn.disabled = true;
    const note = ($("#activate-pending-note")?.value || "").trim();
    const { data: n, error } = await supa.rpc("admin_activate_all_pending",
      { p_license_note: note, p_provider: provider });
    if (error) { if (btn) btn.disabled = false;
      return toast("Falha ao ativar (rode a migração admin_ativar_invisiveis): " + error.message); }
    catalog = [];
    toast(n ? `👁 ${n} canal(is) tirado(s) do invisível e ativado(s) na grade.`
      : "Nenhum canal invisível foi ativado.");
    mountAdminChannels();
  };
  const activateAllBtn = $("#activate-pending-all");
  if (activateAllBtn) activateAllBtn.onclick = () => activatePending(null, activateAllBtn);
  box.querySelectorAll("[data-activate-provider]").forEach(b =>
    b.onclick = () => activatePending(b.dataset.activateProvider, b));
  const adultCleanupBtn = $("#remove-invalid-adult");
  if (adultCleanupBtn) adultCleanupBtn.onclick = async () => {
    if (!confirm(`Testar os ${adultChannels.length} canais adultos e remover ` +
      "só os inválidos?\n\nCada um é testado duas vezes; só sai quem não " +
      "responder nas duas. Quem funcionar fica. A exclusão não tem volta."))
      return;
    adultCleanupBtn.disabled = true;
    const status = $("#adult-cleanup-status");
    const say = (t) => { if (status) status.textContent = t; };
    // verificar-canais: admin logado, ids até 500, devolve results
    // online/offline e pode vir parcial (deadline) — parcial NÃO vira
    // exclusão: quem não foi testado é tentado de novo e, se ainda
    // assim não voltar resultado, fica (sem prova = não apaga).
    const probe = async (ids, label) => {
      const out = new Map();
      let queue = [...ids];
      for (let round = 0; round < 2 && queue.length; round++) {
        const missing = [];
        for (let i = 0; i < queue.length; i += 100) {
          const batch = queue.slice(i, i + 100);
          say(`${label}: testando ${Math.min(i + 100, queue.length)}/${queue.length}…`);
          const r = await fn("verificar-canais",
            { ids: batch, limit: batch.length });
          const seen = new Set();
          (r.results || []).forEach(x => { out.set(x.id, x.status); seen.add(x.id); });
          batch.forEach(id => { if (!seen.has(id)) missing.push(id); });
        }
        queue = missing;
      }
      return out;
    };
    try {
      const ids = adultChannels.map(i => i.id);
      const first = await probe(ids, "1ª rodada");
      const failedOnce = ids.filter(id => first.get(id) === "offline");
      const second = failedOnce.length
        ? await probe(failedOnce, "2ª rodada (só os que falharam)")
        : new Map();
      const invalid = failedOnce.filter(id => second.get(id) === "offline");
      const kept = ids.length - invalid.length;
      if (!invalid.length) {
        say(`Nenhum inválido confirmado: ${kept} adulto(s) ficaram.`);
        toast("Nenhum canal adulto inválido confirmado — nada removido.");
        adultCleanupBtn.disabled = false;
        return;
      }
      say(`Removendo ${invalid.length} inválido(s)…`);
      let removed = 0;
      for (let i = 0; i < invalid.length; i += 100) {
        const batch = invalid.slice(i, i + 100);
        // import_items primeiro: sem isso o item volta como pendente
        // numa reimportação/relatório; materials depois (cascade limpa
        // planos/permissões/health).
        const { error: e1 } = await supa.from("import_items")
          .delete().in("material_id", batch);
        if (e1) throw new Error("import_items: " + e1.message);
        const { data: gone, error: e2 } = await supa.from("materials")
          .delete().in("id", batch).select("id");
        if (e2) throw new Error("materials: " + e2.message);
        removed += (gone || []).length;
      }
      catalog = [];
      toast(`🗑 ${removed} canal(is) adulto(s) inválido(s) removido(s); ` +
        `${kept} que funcionam ficaram.`);
      mountAdminChannels();
    } catch (e) {
      say("Falhou: " + e.message + " — nada além do já removido foi apagado.");
      toast("Falha na limpeza dos adultos: " + e.message);
      adultCleanupBtn.disabled = false;
    }
  };
  $("#channels-config-form").onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    const cfg = { demo_seconds: Math.min(3600, Math.max(10, Number(f.get("demo_seconds")) || 60)) };
    const { error } = await supa.from("settings")
      .upsert({ key: "channels_config", value: JSON.stringify(cfg) }, { onConflict: "key" });
    toast(error ? "Não salvou (rode a migração canais premium)." : "Demo padrão salva.");
  };
  $("#epg-form").onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target), file = f.get("epg_file");
    const status = $("#epg-status");
    try {
      let text = "";
      if (file && file.size) text = await file.text();
      else if (String(f.get("epg_url") || "").startsWith("https://")) {
        status.textContent = " Baixando EPG…";
        const r = await fetch(String(f.get("epg_url")));
        if (!r.ok) throw new Error("EPG respondeu " + r.status);
        text = await r.text();
      }
      if (!text) return toast("Cole a URL do EPG ou envie o arquivo XMLTV.");
      const programs = parseXmltv(text);
      if (!programs.length) throw new Error("nenhum programa válido no XMLTV");
      const byEpg = new Map();
      adminChannels.forEach(i => [i.epg_id, i.tvg_id, i.name].forEach(k => {
        const n = normEpgKey(k); if (n && !byEpg.has(n)) byEpg.set(n, i.id); }));
      const rows = programs.map(p => ({ ...p,
        material_id: byEpg.get(normEpgKey(p.epg_id)) || null,
        source: "globetv-brazil1" }));
      status.textContent = ` Importando ${rows.length} programas…`;
      await supa.from("epg_programs").delete().eq("source", "globetv-brazil1");
      let inserted = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await supa.from("epg_programs").insert(rows.slice(i, i + 500));
        if (error) throw error; inserted += Math.min(500, rows.length - i);
      }
      catalog = [];
      status.textContent = ` Pronto: ${inserted} programas importados.`;
      toast(`EPG importado: ${inserted} programas.`);
    } catch (err) { status.textContent = " Falhou: " + err.message;
      toast("Falha no EPG: " + err.message + " Se foi pela URL, envie o arquivo .xml."); }
  };
  // Relatório de importação só carrega ao clicar: baixar até 10 mil
  // itens junto com o admin deixava a abertura pesada sem necessidade.
  const impBox = $("#import-admin");
  impBox.innerHTML = `<h4>Relatório de importação</h4>
    <p class="muted">Carrega sob demanda para o painel abrir leve.</p>
    <button class="outline small" id="load-import-report">Ver relatório de importação</button>`;
  impBox.querySelector("#load-import-report").onclick = (ev) => {
    ev.target.disabled = true; ev.target.textContent = "Carregando relatório…";
    mountImportAdmin(impBox).catch(() => {}); };
}

/* ---------- addons unificados (manifest -> catálogos/metadados) ----------
   Catálogo informativo para todos; reprodução SÓ addon ativado pelo admin,
   com autorização confirmada, plano permitido e assinatura ativa validada.
   Sem DRM bypass: só stream HTTPS direto devolvido pelo addon autorizado. */
let addonsCache = null;
// Colar 2 manifests de uma vez (espaço/quebra de linha) gravava as duas URLs
// num campo só e a validação falhava (Hanime+JAV em 31/12). Separa sempre.
const splitManifestUrls = (text) =>
  [...new Set(String(text || "").match(/https:\/\/[^\s"'<>]+/g) || [])];
// Cura registro já gravado com URLs juntas: vira um addon por URL, sem
// duplicar quem já existe limpo (o registro limpo ganha nome/versão).
function expandAddonEntries(list) {
  const byUrl = new Map();
  for (const a of list || []) {
    const urls = splitManifestUrls(a?.manifestUrl);
    if (!urls.length) continue;
    urls.forEach((url, i) => {
      const entry = { ...a, manifestUrl: url };
      const prev = byUrl.get(url);
      if (!prev || (prev._split && urls.length === 1)) byUrl.set(url, { ...entry, _split: urls.length > 1 && i > 0 });
    });
  }
  return [...byUrl.values()].map(({ _split, ...a }) => a);
}
async function loadAddons() {
  if (addonsCache) return addonsCache;
  let list = savedAddons();
  try {
    const { data } = await supa.from("settings").select("value")
      .eq("key", "addons_config").single();
    const remote = JSON.parse(data?.value || "[]");
    if (Array.isArray(remote) && remote.length) {
      const byUrl = new Map(remote.map(a => [a.manifestUrl, a]));
      list.forEach(a => { if (!byUrl.has(a.manifestUrl)) byUrl.set(a.manifestUrl, a); });
      list = [...byUrl.values()];
    }
  } catch { /* usa local */ }
  addonsCache = expandAddonEntries(list).map(a => ({ enabled: true, plans: [], blockReason: "",
    availability: "unknown", ...a }));
  return addonsCache;
}
async function saveAddons(list) {
  addonsCache = list;
  safeSetLocal("maxflix_addons", JSON.stringify(list));
  await supa.from("settings").upsert(
    { key: "addons_config", value: JSON.stringify(list) }, { onConflict: "key" });
}
const addonBase = (a) => String(a.manifestUrl || "").replace(/\/manifest\.json.*$/, "");
function addonBlockReason(a) {
  if (!a.enabled) return a.blockReason || "Addon desativado pelo administrador.";
  if (!a.rightsConfirmed) return "Pendente de autorização: reprodução bloqueada até regularizar.";
  if (a.availability === "offline") return "Addon indisponível na última revalidação.";
  if (!isAdmin() && !activeSub()) return "Assinatura ativa necessária (liberada após pagamento Mercado Pago confirmado; vencida bloqueia).";
  if (!isAdmin() && a.plans?.length && !a.plans.includes(subscription?.plan_id))
    return "Seu plano não inclui este addon.";
  return "";
}
async function addonFetch(a, path, signal, timeoutMs = 8000) {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  if (signal) { if (signal.aborted) ctl.abort();
    else signal.addEventListener("abort", onAbort, { once: true }); }
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(addonBase(a) + path, { signal: ctl.signal });
    // Addon de catálogo nem sempre serve o recurso pedido (ex.: /meta):
    // devolve a página HTML dele com status 200 e o r.json() quebrava com
    // "Unexpected token '<', "<!DOCTYPE "..." na cara do usuário. Lê como
    // texto e só aceita JSON de verdade; o resto vira erro tratável p/
    // quem chama tentar outra fonte.
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!r.ok) throw new Error("addon respondeu " + r.status);
    if (!data || typeof data !== "object")
      throw new Error("o addon respondeu uma página em vez de dados");
    return data;
  } finally { clearTimeout(timer);
    signal?.removeEventListener?.("abort", onAbort); }
}
/* Player de transmissão de addon autorizado. O addon costuma devolver VÁRIAS
   fontes e a primeira pode estar fora do ar, bloquear o site (hotlink) ou
   vir num formato que o navegador não toca (mkv/avi) — antes o player
   pegava só a primeira e ficava preto em 0:00 sem dizer nada. Agora ordena
   as fontes tocáveis no navegador, tenta uma a uma com timeout e, se
   nenhuma tocar, mostra o motivo na tela. Sem DRM bypass: fonte com DRM,
   torrent (infoHash) ou que exige cabeçalhos especiais (proxyHeaders, que o
   navegador não pode enviar) vai para o fim da fila. */
/* Idioma da fonte (ordem do dono 31/12 14:10-14:13, revista
   31/12 15:38): portugues SEMPRE primeiro -- dublado PT-BR,
   legendado PT-BR, catalogo BR. So quando NAO tem portugues e
   que toca ingles/espanhol, com legenda PT ligada quando a
   fonte traz faixa PT (embutida ou externa). Titulo que ja tem
   fonte em portugues nunca cai pro ingles. Anime igual: dublado
   PT e japones/ingles com legenda PT na frente; sem PT, ingles/
   espanhol de reserva. Sinais reais das fontes: bandeira
   (NoTorrent manda 🇵🇹/🇲🇽/🌐), "Audio Portugues/Latino/Original",
   dublado/legendado, faixa de legenda pt e addon brasileiro
   (catalogo PT: Fenix/Filmes, Frost, Pleiades, AnimesFHD, Brazuca,
   Iracemaflix -- fonte sem sinal deles e PT; de addon gringo sem
   sinal PT nao entra). Entre as PT: 1080p dublado, melhor imagem
   porem leve (menor arquivo entre os 1080p bons); sem 1080p,
   melhor qualidade que toca liso (720p antes de 4K pesado). */
const BR_ADDON = /fenix|filmes|frost|pleiades|animesfhd|brazuca|iracema/i;
/* Marca d'agua/propaganda de outro site (bug 31/12 15:03: Big Bang
   com "Visite: BaixarSeriesMP4.eu" queimado na imagem): fonte assim
   NUNCA toca, mesmo sendo a unica em portugues. Sinais: nome do
   site de download no titulo/nome/URL, "visite:/acesse:" e dominio
   solto no titulo da fonte. */
const WATERMARK = /baixar\s*(series|filmes|torrent|mp4)|baixarseries|baixarfilmes|comandotorrents|torrentdosfilmes|embedplay|embed\s*play|visite\s*:|acesse\s*:|www\.[\w-]+\.(eu|com|net|org|site|online|xyz|top|info|biz)\b/i;
function streamWatermarked(st) {
  const txt = [st.name, st.title, st.description].filter(Boolean).join(" \n ");
  if (WATERMARK.test(txt)) return true;
  // Dominio de site de download dentro do titulo/nome (nao na URL,
  // que e o CDN legitimo da fonte): "Filme.Dublado.SiteXYZ.eu".
  if (/[\w-]+\.(eu|xyz|top|site|online|biz|cc|info)\b/i.test(txt)) return true;
  try {
    const host = new URL(st.url || "").hostname;
    if (/baixar|torrent|embedplay/i.test(host)) return true;
  } catch {}
  return false;
}
/* Propaganda/slate no lugar do filme (dono 31/12 17:21: Homem-Aranha
   tocou "PREMIUM MEMBERS ONLY / Subscribe today", 8s, e fechou sem
   iniciar). Causa conferida: o addon JAV (adulto, na lista geral)
   devolve essa propaganda pra QUALQUER id de filme -- name
   "Premium / Notice", description "Premium members only / Subscribe
   today", url premium-only.mp4. Fonte assim NUNCA toca: nem no filme
   comum, nem na area +18. Idem trailer oficial e arquivo minusculo
   (sample/propaganda) em filme/episodio. */
const SLATE_RE = /premium\s*members?\s*only|members?\s*only|premium\s*only|premium[-_ ]?notice|subscribe\s*(today|now)|assine\s*(hoje|agora|ja|já)|somente\s*(para\s*)?(membros|assinantes)\s*premium/i;
function streamSlate(st, adult = false) {
  const txt = [st.name, st.title, st.description].filter(Boolean).join(" \n ");
  if (SLATE_RE.test(txt)) return true;
  try {
    const path = new URL(st.url || "").pathname;
    if (/premium[-_]?only|members?[-_]?only|subscribe[-_]?today/i.test(path))
      return true;
  } catch {}
  if (adult) return false; // video curto adulto legitimo nao e propaganda
  if (/\bofficial\s+trailer\b|\btrailer\s+oficial\b/i.test(txt)) return true;
  const size = txt.match(/([\d.,]+)\s*(GB|MB|KB)\b/i);
  if (size) {
    const mb = parseFloat(size[1].replace(",", "."))
      * (/gb/i.test(size[2]) ? 1024 : /kb/i.test(size[2]) ? 1 / 1024 : 1);
    if (mb > 0 && mb < 15) return true; // filme/episodio nao cabe em <15MB
  }
  return false;
}
/* Addon adulto da lista geral (Midnight, Porn Tube, OnlyPorn, Hanime,
   JAV): fora da area +18 ele nao busca fonte de filme/serie comum --
   era ele que injetava a propaganda premium no Homem-Aranha. */
const ADULT_ADDON_RE = /(hentai|porn|xxx|onlyfans|pornhub|xvideos|redtube|brazzers|hanime|\bjav\b|midnight|onlyporn|\+18|18\+)/i;
const isAdultAddonConfig = (a) =>
  ADULT_ADDON_RE.test([a?.name, a?.manifestUrl].filter(Boolean).join(" "));
/* Duracao minima pra ser o filme/episodio de verdade: propaganda tem
   segundos; trailer, 2-3 min. Com runtime conhecido, exige pelo menos
   1/4 dele; sem runtime, 3 min. Adulto: sem minimo (curto legitimo). */
function expectedRuntimeSec(meta) {
  const raw = meta?.runtimeMinutes ?? meta?.runtime ?? "";
  if (typeof raw === "number" && raw > 0) return raw * 60;
  const t = String(raw).toLowerCase();
  const h = t.match(/(\d+)\s*h/), m = t.match(/(\d+)\s*(min|m\b)/);
  if (h || m) return (h ? +h[1] * 3600 : 0) + (m ? +m[1] * 60 : 0);
  const n = parseFloat(t);
  return Number.isFinite(n) && n > 0 ? n * 60 : 0;
}
function minPlayableSec(meta, episode = null, adult = false) {
  if (adult) return 0;
  const exp = expectedRuntimeSec(meta);
  return exp >= 600 ? Math.max(180, exp * 0.25) : 180;
}
const isSlateDuration = (durSec, meta, episode = null, adult = false) =>
  durSec > 0 && durSec < minPlayableSec(meta, episode, adult);
/* Titulo so-propaganda fora do catalogo (dono 31/12 18:55: "os que
   tiver isso remova", print da tela "fontes vieram so com
   propaganda"): a fonte so e conhecida ao abrir o titulo, entao ao
   detectar que TODAS as fontes (inclusive addon lento) sao slate,
   o titulo e escondido neste aparelho -- some das grades, busca,
   destaques, vitrine, continuar assistindo e do +18 -- e sai da
   tela na hora. Nao apaga nada no servidor: vale 7 dias e volta
   sozinho pra retestar; se fonte boa aparecer antes, o play limpa
   a marca. Adulto tem chave propria e nunca vaza pra fora do +18. */
const SLATE_HIDDEN_KEY = "maxflix_slate_hidden_v1";
const SLATE_HIDDEN_TTL = 7 * 24 * 60 * 60 * 1000;
function slateHiddenMap() {
  let map = {};
  try { map = JSON.parse(localStorage.getItem(SLATE_HIDDEN_KEY) || "{}"); }
  catch { map = {}; }
  const now = Date.now();
  let changed = false;
  for (const k of Object.keys(map))
    if (!(map[k] > now)) { delete map[k]; changed = true; }
  if (changed) safeSetLocal(SLATE_HIDDEN_KEY, JSON.stringify(map));
  return map;
}
function slateTitleKeys(meta, adult = false) {
  const pre = adult ? "adulto:" : "";
  const keys = [];
  const type = String(meta?.type || "").toLowerCase();
  const ids = [meta?.id, meta?.metaId, meta?.imdb_id, meta?.imdbId]
    .filter(Boolean).map(String);
  for (const id of ids) {
    if (type) keys.push(`${pre}${type}:${id}`);
    keys.push(`${pre}id:${id}`);
  }
  const name = normTitle(meta?.name || meta?.title || "");
  if (name) keys.push(`${pre}nome:${name}`);
  return keys;
}
function isSlateHiddenTitle(meta, type = "", adult = false) {
  const m = type && !meta?.type ? { ...meta, type } : meta;
  const map = slateHiddenMap();
  return slateTitleKeys(m, adult).some(k => map[k] > Date.now());
}
function markSlateHiddenTitle(meta, adult = false) {
  const keys = slateTitleKeys(meta, adult);
  if (!keys.length) return false;
  const map = slateHiddenMap();
  const until = Date.now() + SLATE_HIDDEN_TTL;
  keys.forEach(k => { map[k] = until; });
  // Teto de tamanho: mantem os 500 mais recentes.
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 500);
  safeSetLocal(SLATE_HIDDEN_KEY, JSON.stringify(Object.fromEntries(entries)));
  removeSlateCardsFromDom(meta, adult);
  return true;
}
function unmarkSlateHiddenTitle(meta, adult = false) {
  const map = slateHiddenMap();
  let changed = false;
  slateTitleKeys(meta, adult).forEach(k => {
    if (k in map) { delete map[k]; changed = true; } });
  if (changed) safeSetLocal(SLATE_HIDDEN_KEY, JSON.stringify(map));
}
/* Tira o card da tela na hora (grade/busca/destaque atras da ficha):
   casa pelo id no data-addon-meta/data-adult-meta e pelo nome. */
function removeSlateCardsFromDom(meta, adult = false) {
  if (typeof document === "undefined") return;
  const ids = [meta?.id, meta?.metaId].filter(Boolean).map(String);
  const name = normTitle(meta?.name || meta?.title || "");
  document.querySelectorAll("[data-addon-meta],[data-adult-meta],.show-card")
    .forEach(el => {
      const ref = el.dataset.addonMeta || el.dataset.adultMeta || "";
      const refId = ref.split("|").pop();
      const elName = normTitle(el.title || el.getAttribute("aria-label") || "");
      if ((ids.length && ids.includes(refId)) || (name && elName === name))
        el.remove();
    });
}
function streamLangTier(st, anime = false) {
  const txt = [st.name, st.title, st.description].filter(Boolean).join(" \n ");
  const addon = String(st._addon || "");
  const ptAudio = /🇧🇷|🇵🇹|dublado|portugu[eê]s|pt[-_ ]?br|[áa]udio\s*pt\b|\bpor\b[^\n]{0,20}(audio|áudio)/i.test(txt)
    || (BR_ADDON.test(addon) && /dual\s*[áa]udio/i.test(txt));
  const subLangs = (st.subtitles || []).map(x => x.lang || x.language || "");
  const ptSub = /legendado|legenda[^\n]{0,24}(portugu|pt[-_ ]?br|\bpt\b)|sub[^\n]{0,16}(portugu|pt[-_ ]?br|\bpor\b)/i.test(txt)
    || subLangs.some(isPtLang);
  if (ptAudio) return 30;
  if (ptSub) return 20; // inclui ingles/espanhol/japones COM legenda PT
  const enEs = /🇲🇽|🇪🇸|🇺🇸|🇬🇧|audio latino|latino|castellano|espa[nñ]ol|original audio|english|ingl[eê]s/i.test(txt);
  const other = /🇹🇷|t[üu]rk|hindi|tamil|telugu|italiano|fran[cç]ais|deutsch|japon[eê]s|japanese/i.test(txt);
  if (BR_ADDON.test(addon) && !enEs && !other) return 15; // catalogo PT sem sinal: abaixo do legendado PT explicito (rip BR sem sinal pode vir com marca de outro site)
  // Reserva (dono 31/12 15:38): sem portugues, ingles/espanhol
  // toca -- sempre abaixo de qualquer fonte PT, e o play espera
  // o addon PT lento antes de liberar so com reserva.
  if (enEs) return 10;
  if (other) return 0; // turco/hindi/japones cru etc.: fora
  return 5; // sem sinal de idioma (addon gringo): provavel ingles original, ultima reserva
}
/* Legenda PT buscada nas outras fontes do MESMO titulo/episodio
   (dono 31/12 21:19: "tem uns que ja vem legenda ai nao precisa;
   esse veio sem legenda ai precisa"). Fonte dublado PT ou que
   declara "legendado" (legenda queimada/embutida na imagem) NAO
   recebe faixa externa, pra nao duplicar. Fonte sem legenda
   nenhuma (audio original/japones/ingles sem sinal PT) recebe a
   faixa PT externa que outra fonte do mesmo episodio trouxe,
   ligada por padrao. */
function streamDeclaresPt(st) {
  const txt = [st.name, st.title, st.description].filter(Boolean).join(" \n ");
  const addon = String(st._addon || "");
  const ptAudio = /🇧🇷|🇵🇹|dublado|portugu[eê]s|pt[-_ ]?br|[áa]udio\s*pt\b/i.test(txt)
    || (BR_ADDON.test(addon) && /dual\s*[áa]udio/i.test(txt));
  const ptBurned = /legendado|legenda[^\n]{0,24}(portugu|pt[-_ ]?br|\bpt\b)/i.test(txt);
  return ptAudio || ptBurned;
}
function ptSubtitlePool(candidates) {
  const seen = new Set(); const out = [];
  for (const c of candidates || [])
    for (const s of c.subtitles || []) {
      if (!isPtLang(s.lang || s.language)) continue;
      if (!/^https?:\/\//.test(s.url || "") || seen.has(s.url)) continue;
      seen.add(s.url); out.push({ url: s.url, lang: "por" });
    }
  return out;
}
function subtitlesForSource(st, candidates) {
  const own = [...(st.subtitles || [])]
    .filter(s => /^https?:\/\//.test(s.url || ""))
    .map(s => ({ url: s.url, lang: String(s.lang || s.language || "") }));
  if (own.some(s => isPtLang(s.lang))) return own;
  if (streamDeclaresPt(st)) return own; // queimada/dublado: nao duplicar
  const pool = ptSubtitlePool(candidates)
    .filter(s => !own.some(o => o.url === s.url));
  return [...pool, ...own];
}
function streamQualityScore(st) {
  const txt = [st.name, st.title, st.description].filter(Boolean).join(" \n ");
  let q = 25; // sem resolucao declarada: meio-termo
  if (/2160p|\b4k\b|uhd/i.test(txt)) q = 30;
  else if (/1080p|full\s*hd|\bfhd\b/i.test(txt)) q = 50;
  else if (/720p/i.test(txt)) q = 38;
  else if (/480p/i.test(txt)) q = 20;
  else if (/360p/i.test(txt)) q = 10;
  else if (/\bhd\b/i.test(txt)) q = 34;
  // Leve entre os bons: arquivo gigante trava em TV box/celular;
  // penaliza so o excesso (acima de ~3 GB), sem premiar arquivo
  // minusculo de imagem ruim.
  const size = txt.match(/([\d.,]+)\s*(GB|MB)\b/i);
  if (size) {
    const gb = parseFloat(size[1].replace(",", "."))
      * (/mb/i.test(size[2]) ? 1 / 1024 : 1);
    if (gb > 3) q -= Math.min(18, (gb - 3) * 2.5);
    else if (gb > 0 && gb < 0.25) q -= 4;
  }
  const seeds = txt.match(/👤\s*(\d+)/);
  if (seeds) q += Math.min(4, Math.log10(1 + Number(seeds[1])) * 2);
  return q;
}
const isAnimeMeta = (meta, addonName = "") =>
  meta?.type === "anime" || /animesfhd/i.test(addonName || "")
  || (meta?.genres || []).some(g =>
    /^(animation|animação|anime)$/i.test(String(g).trim()));
function streamCandidates(streams, opts = {}) {
  const score = (st) => {
    const url = String(st.url || "");
    let s = 0;
    // Embed oficial entra como ALTERNATIVA: HLS/DASH/MP4 direto segue
    // primeiro (anime/filme que ja tocava nao muda de rota).
    if (detectStreamFormat(url, st.type) === "embed") s += 1;
    if (/\.(mp4|webm|m4v)($|\?)/i.test(url) || /\.m3u8($|\?)/i.test(url)
        || /\.mpd($|\?)/i.test(url)) s += 3; // HLS/DASH/arquivo: player universal
    if (/\.(ts|flv)($|\?)/i.test(url)) s += 1; // MPEGTS.js toca, mas sem ABR
    if (/\.(mkv|avi|wmv|mpg|mpeg)($|\?)/i.test(url)) s -= 5; // codec sem suporte web
    if (/^https:\/\//i.test(url)) s += 1;
    if (st.behaviorHints?.proxyHeaders?.request) s -= 1; // proxy manda os headers
    if (st.behaviorHints?.notWebReady) s -= 2;
    return s;
  };
  const rank = (st) => opts.adult
    ? score(st)
    : streamLangTier(st, opts.anime) * 1000
      // Fonte que declara o episodio certo na frente da sem
      // declaracao (a sem declaracao pode ser outro episodio
      // rotulado errado pelo addon: T4 tocando a T1, 31/12 16:35).
      + (opts.episode && declaredMatches(st, opts.episode) ? 500 : 0)
      + streamQualityScore(st) * 10 + score(st);
  const seen = new Set();
  const cands = (streams || [])
    // Fonte embed pode vir em url, embed_url ou externalUrl (Stremio:
    // pagina oficial do fornecedor) -- so entra se for incorporacao
    // oficial valida; pagina comum continua fora.
    .flatMap(st => {
      const embed = [st.embed_url, st.embedUrl, st.externalUrl, st.url]
        .map(validEmbedPlayerUrl).find(Boolean);
      if (!embed) return [st];
      if (detectStreamFormat(st.url, st.type) === "embed"
          || !/^https?:\/\//.test(st.url || ""))
        return [{ ...st, url: embed, type: "embed" }];
      // Direto continua primeiro; embed oficial vira fonte reserva
      // (no PC, se CORS/hotlink matar o direto, o iframe salva).
      return [st, { ...st, url: embed, type: "embed" }];
    })
    // HTTP tambem entra: no PC toca pela extensao ou pelo proxy
    // assinado (mixed content nao barra mais), no APK direto.
    .filter(st => /^https?:\/\//.test(st.url || "")
        && !st.drm && !st.infoHash)
    // Nunca fonte com marca d'agua/propaganda de outro site.
    .filter(st => !streamWatermarked(st))
    // Nunca propaganda premium/trailer/sample no lugar do filme
    // (31/12 17:21), e addon adulto nao injeta fonte fora do +18.
    .filter(st => !streamSlate(st, opts.adult))
    .filter(st => opts.adult || !ADULT_ADDON_RE.test(String(st._addon || "")))
    // Portugues primeiro; ingles/espanhol so de reserva quando nao
    // tem PT (tier menor nunca passa na frente). Outro idioma
    // declarado (turco/hindi/japones cru) fica fora.
    .filter(st => opts.adult || streamLangTier(st, opts.anime) > 0)
    .filter(st => !seen.has(st.url) && seen.add(st.url))
    .sort((a, b) => rank(b) - rank(a));
  // Fonte que declara OUTRO episodio (T01 EP01 pedido T04 EP01)
  // sai SEMPRE, mesmo sozinha: tocar episodio errado e pior que
  // nao tocar (dono 31/12 16:35, T4 ainda era a T1 -- a fonte
  // errada rapida liberava o play antes da certa chegar).
  // Idem fonte buscada por id de outra temporada mesmo episodio
  // (_sid :1:1 pedido :4:1). Absoluto declarado (:1:51) vale.
  const want = opts.episode;
  if (want && want.season >= 1 && want.episode >= 1) {
    return cands.filter(st => {
      const d = declaredEpisode(st);
      if (d && !declaredMatches(st, want)) return false;
      const sid = String(st._sid || "").match(/:(\d{1,2}):(\d{1,3})$/);
      if (sid && Number(sid[1]) !== want.season
          && Number(sid[2]) === want.episode) return false;
      return true;
    });
  }
  return cands;
}
/* Leitura rapida das fontes (pedido dele 30/12 22:42: "ler + rapido"):
   o primeiro addon com fonte EM PORTUGUES libera o play apos
   carencia curta. Fonte so em ingles/espanhol (reserva, dono
   31/12 15:38) NAO libera na hora: espera mais o addon PT lento
   (o portugues costuma ser o lento) e so libera a reserva se
   nenhum portugues aparecer na janela. Lentos entram depois
   como reserva (moreStreams). */
function firstUsableStreams(jobs, graceMs = 600, opts = {}) {
  return new Promise((resolve) => {
    const arrived = new Array(jobs.length).fill(null);
    let settled = 0, graceTimer = null, done = false, firstAt = 0;
    const finish = () => { if (done) return; done = true;
      clearTimeout(graceTimer);
      resolve(arrived.filter(Boolean).flat()); };
    if (!jobs.length) return finish();
    jobs.forEach((job, i) => Promise.resolve(job)
      .then((streams) => { arrived[i] = streams || []; })
      .catch(() => { arrived[i] = []; })
      .then(() => {
        settled++;
        if (settled >= jobs.length) return finish();
        const cands = arrived.filter(Boolean)
          .flatMap((s) => streamCandidates(s, opts));
        if (!cands.length) return;
        // Fonte limpa dublado PT explicito (tier 30) libera rapido.
        // So catalogo BR/legendado ate agora: espera mais um pouco o
        // addon lento com dublado limpo (era a fonte de antes; a
        // rapida de catalogo veio com marca de outro site). So
        // reserva ingles/espanhol: espera ainda mais o portugues
        // antes de liberar -- titulo com PT nunca toca em ingles
        // so porque o addon gringo respondeu primeiro.
        const bestTier = opts.adult ? 30 : Math.max(
          ...cands.map((c) => streamLangTier(c, opts.anime)));
        if (!firstAt) firstAt = Date.now();
        let waitTotal = bestTier >= 30 ? graceMs
          : bestTier >= 15 ? Math.max(graceMs, 3000)
          : Math.max(graceMs, 6000);
        // Episodio sem nenhuma fonte declarando o episodio certo:
        // a rapida sem declaracao pode ser outro episodio; espera
        // o addon que declara (FenixFlix T04 EP01) antes de liberar.
        if (opts.episode && !cands.some(c =>
            declaredMatches(c, opts.episode)))
          waitTotal = Math.max(waitTotal, 4000);
        const left = Math.max(graceMs,
          waitTotal - (Date.now() - firstAt));
        clearTimeout(graceTimer);
        graceTimer = setTimeout(finish, left);
      }));
  });
}
const isHlsUrl = (url) => /\.m3u8($|\?)/i.test(url) || /[?&](format|type)=m3u8/i.test(url);
// Logo do titulo no meio do player web enquanto carrega (pedido dele
// 30/12 22:22: "no pc tambem quero a logo do que vai passar"), igual ao
// APK: logo larga brilhando/pulsando, sem caixa; se nao carregar tenta
// capa, depois fundo, e so entao a letra inicial. Nome uma vez so, embaixo
// da logo; o titulo do canto volta quando o video toca.
const streamLoadingLogos = (meta) =>
  [...new Set([meta?.logo, meta?.poster, meta?.background]
    .map(cleanLogoUrl).filter(Boolean))];
function streamLoadingHTML(meta, fallbackTitle, text = "Carregando transmissão…") {
  const title = cleanPlayerTitle(meta?.title || meta?.name || fallbackTitle,
    "Transmissão");
  const letter = esc((title.match(/[\p{L}\p{N}]/u) || ["M"])[0].toUpperCase());
  const hasLogo = streamLoadingLogos(meta).length > 0;
  return `<div class="stream-loading" data-stream-status role="status"
      aria-label="${esc(text)} ${esc(title)}">
    <img class="stream-loading-logo" data-stream-loading-logo alt="" hidden>
    <div class="stream-loading-letter" data-stream-loading-letter${hasLogo ? " hidden" : ""}>${letter}</div>
    <b>${esc(title)}</b><p class="muted">${esc(text)}</p></div>`;
}
/* Carregamento limpo ao clicar Assistir/episodio (dono 31/12 19:02:
   tela preta feia embaixo da ficha +18, capa pequena e titulo
   repetido): spinner discreto por cima da ficha, sem capa/titulo. */
const cleanLoadingHTML = (text = "Buscando transmissão autorizada…") =>
  `<div class="clean-loading" data-stream-status role="status"
     aria-label="${esc(text)}"><div class="clean-spinner" aria-hidden="true"></div>
     <p>${esc(text)}</p></div>`;
function bindStreamLoadingLogo(root, meta) {
  const img = root?.querySelector?.("[data-stream-loading-logo]");
  const letter = root?.querySelector?.("[data-stream-loading-letter]");
  const logos = streamLoadingLogos(meta);
  if (!img || !logos.length) return;
  let i = 0;
  img.onload = () => { img.hidden = false; if (letter) letter.hidden = true; };
  img.onerror = () => {
    i++;
    if (i < logos.length) img.src = logos[i];
    else { img.hidden = true; if (letter) letter.hidden = false; }
  };
  img.src = logos[0];
}
/* Rota reserva do PC p/ filme/serie de addon (30/12 22:32: roda no
   cel, nao no navegador): o APK busca direto sem CORS e com
   Referer/UA da fonte; o navegador morre em CORS/hotlink/HTTP.
   entregar-material emite URL de proxy assinada (admin/assinante)
   e o stream-proxy busca igual ao APK. Cache por fonte. */
const addonProxyCache = new Map();
function addonProxyUrl(stream) {
  const key = stream.url;
  if (!addonProxyCache.has(key)) {
    const promise = withTimeout(fn("entregar-material", {
      addon_url: stream.url,
      referer: stream.behaviorHints?.proxyHeaders?.request?.Referer || "",
      user_agent: stream.behaviorHints?.proxyHeaders?.request?.["User-Agent"] || "",
    }), 6000, "proxy_timeout").then((d) => d?.proxy_url || null)
      .catch(() => null);
    addonProxyCache.set(key, promise);
    setTimeout(() => addonProxyCache.delete(key), 5 * 60 * 1000);
  }
  return addonProxyCache.get(key);
}
// Navegacao de episodio no player nativo (pedido 31/12 00:32: setinha
// de voltar p/ ficha + botao proximo episodio no APK e no desktop).
// O site guarda o contexto da serie aberta (episodios ordenados por
// temporada/episodio, extras no fim) e o player pede o proximo/anterior
// por MaxFlixNativeEpisodeRequest; a fonte volta por deliverEpisode,
// sem fechar o player nem voltar pra ficha. Payload antigo (sem
// "episode") continua tocando igual nas versoes velhas.
/* Continuar de onde parou (31/12 13:36, pedido do dono: "sempre
   volta do inicio" era o bug). Posicao salva por titulo/episodio
   neste aparelho (site, APK e desktop usam a mesma pagina/ponte,
   entao vale nos tres); periodico + pausa/fechar/trocar. Margem:
   <30s ou faltando <60s/5% pro fim = comeca do inicio; terminou =
   assistido, proximo episodio comeca do inicio. */
const WATCH_KEY = "maxflix_watch_progress";
let currentNativeWatch = null;
let pendingNativePlay = null; // contexto p/ pular propaganda no nativo
let pendingResumeStream = null;
function watchStore() {
  try { return JSON.parse(localStorage.getItem(WATCH_KEY) || "{}"); }
  catch { return {}; }
}
function watchSaveAll(store) {
  const entries = Object.entries(store)
    .sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0)).slice(0, 60);
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(Object.fromEntries(entries))); }
  catch {}
}
function resumeSeconds(entry) {
  const pos = Number(entry?.pos) || 0, dur = Number(entry?.dur) || 0;
  if (entry?.finished || pos < 30) return 0;
  if (dur > 0 && (dur - pos < 60 || pos / dur > 0.95)) return 0;
  return Math.max(0, pos - 5); // volta 5s p/ relembrar a cena
}
function watchEntry(watch) {
  if (!watch?.key) return null;
  const store = watchStore();
  // Mesmo episodio aberto por outro catalogo/card (meta id e titulo
  // mudam, ex. "The Big Bang Theory" x "Big Bang: A Teoria"): a
  // posicao salva vale pelo streamId do episodio, nao so pela chave
  // do card -- trocar de fonte/catalogo nao volta pro inicio.
  const ids = new Set([watch.streamId, ...(watch.altIds || [])]
    .filter(Boolean).map(String));
  const matches = Object.values(store).filter(e => e && (
    e.key === watch.key
    || (e.streamId && ids.has(String(e.streamId)))
    || (e.altIds || []).some(x => ids.has(String(x)))));
  if (!matches.length) return null;
  matches.sort((a, b) => resumeSeconds(b) - resumeSeconds(a)
    || (b.updated || 0) - (a.updated || 0));
  return matches[0];
}
function saveWatchProgress(watch, pos, dur) {
  if (!watch?.key || !(pos > 0)) return;
  const store = watchStore();
  const finished = dur > 0 && (dur - pos < 60 || pos / dur > 0.95);
  store[watch.key] = { ...watch, pos: Math.floor(pos),
    dur: Math.floor(dur || store[watch.key]?.dur || 0),
    finished, updated: Date.now() };
  watchSaveAll(store);
}
function bindVideoProgress(video, watch) {
  if (!video || !watch?.key) return;
  const target = resumeSeconds(watchEntry(watch));
  let sought = target <= 0, lastSave = 0;
  const seek = () => {
    if (sought || !video.duration || !isFinite(video.duration)) return;
    sought = true;
    try { video.currentTime = Math.min(target, video.duration - 10); } catch {}
  };
  video.addEventListener("loadedmetadata", seek);
  video.addEventListener("canplay", seek);
  const save = () => saveWatchProgress(watch, video.currentTime, video.duration);
  video.addEventListener("timeupdate", () => {
    if (Date.now() - lastSave > 5000) { lastSave = Date.now(); save(); }
  });
  video.addEventListener("pause", save);
  video.addEventListener("ended", () => {
    saveWatchProgress(watch, video.duration || video.currentTime,
      video.duration);
  });
  const onHide = () => { if (document.hidden) save(); };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", save);
}
function continueWatchingRail() {
  if (kidsActive()) return "";
  const items = Object.values(watchStore())
    .filter(e => resumeSeconds(e) > 0 && e.manifestUrl && e.metaId
      && !e.adult && !isAdultText(e.title)
      && !isSlateHiddenTitle({ id: e.metaId, name: e.title, type: e.type }))
    .sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 14);
  if (!items.length) return "";
  const left = (e) => {
    const m = Math.max(1, Math.round(((e.dur || 0) - e.pos) / 60));
    return e.dur ? `Faltam ${m} min` : "Continuar";
  };
  return `<div class="wrap home-rail"><div class="rail-head">
    <h2>Continuar assistindo</h2></div><div class="rail show-rail">
    ${items.map(e => `<button class="poster" title="${esc(e.title || "")}"
      data-addon-meta="${esc(e.manifestUrl)}|${esc(e.type || "movie")}|${esc(e.metaId)}"
      data-resume-stream="${esc(e.streamId || e.metaId)}">
      ${posterArt(e.title, e.poster)}
      <div class="poster-meta"><b>${esc(e.title || "Sem título")}</b>
      <small>${esc(e.label || "")} ${left(e)}</small></div>
      <span class="watch-bar"><i style="width:${e.dur ? Math.min(100, e.pos / e.dur * 100) : 0}%"></i></span>
    </button>`).join("")}</div></div>`;
}
let nativeEpisodeContext = null;
let nativeEpisodeSeq = 0;
const epLabel = (v) => v
  ? ((v.season ? "T" + v.season : "") + (v.episode ? " E" + v.episode : "")
      + (v.title || v.name ? " · " + (v.title || v.name) : "")).trim()
  : "";
function orderedEpisodes(videos) {
  return [...(videos || [])].sort((a, b) =>
    ((a.season || 9999) - (b.season || 9999))
    || ((a.episode || 0) - (b.episode || 0)));
}
/* Episodio placeholder de temporada anunciada (dono 31/12 15:26:
   Dandadan T3E1 tocava Bakuman): Cinemeta/TVDB lista a temporada
   futura como "Episode 1" sem data, e addon casa a fonte de outro
   anime com esse rotulo. Sem data + titulo generico = ainda nao
   lancou: nao toca, nao vira proximo episodio, ficha mostra EM
   BREVE. Extra (temporada 0) e episodio com titulo de verdade sem
   data continuam tocando. */
const epPlaceholder = (v) => !!v && (v.season || 0) >= 1
  && !(v.released || v.firstAired)
  && /^(episode|episodio|episódio)\s*\d+$/i
    .test(String(v.title || v.name || "").trim());
const epPlayable = (v) => v && !epPlaceholder(v)
  && !((v.released || v.firstAired)
    && new Date(v.released || v.firstAired) > new Date());
function episodePayloadInfo(ctx, currentId) {
  if (!ctx?.videos?.length) return null;
  const idx = ctx.videos.findIndex(v => String(v.id) === String(currentId));
  if (idx < 0) return null;
  const cur = ctx.videos[idx];
  let next = null, prev = null;
  for (let i = idx + 1; i < ctx.videos.length; i++)
    if (epPlayable(ctx.videos[i])) { next = ctx.videos[i]; break; }
  for (let i = idx - 1; i >= 0; i--)
    if (epPlayable(ctx.videos[i])) { prev = ctx.videos[i]; break; }
  return { series_title: ctx.meta?.name || "", current_id: String(cur.id),
    season: cur.season || 0, episode: cur.episode || 0,
    absolute: absoluteEpisodes(cur.altIds || [cur.id], cur),
    episode_title: cur.title || cur.name || "", label: epLabel(cur),
    has_next: !!next, has_prev: !!prev,
    next_label: epLabel(next), prev_label: epLabel(prev) };
}
function buildAddonNativePayload(candidates, meta, episode, watch = null) {
  const logos = streamLoadingLogos(meta);
  const epTxt = episode?.label ? " · " + episode.label : "";
  return {
    title: cleanPlayerTitle((meta?.title || meta?.name
      || candidates[0]?.title || candidates[0]?.name) + epTxt),
    live: false,
    min_duration_ms: Math.round(minPlayableSec(meta, episode) * 1000),
    start_position_ms: Math.round(resumeSeconds(watchEntry(watch)) * 1000),
    episode: episode || null,
    info: { logo_url: logos[0] || "", logo_urls: logos,
      category: [meta?.type === "series" ? "Série" : "Filme",
        episode?.label || "",
        streamAudioInfo([candidates[0]?.name, candidates[0]?.title].filter(Boolean).join(" "))]
        .filter(Boolean).join(" · ") },
    sources: candidates.map((c) => ({ url: c.url,
      type: detectStreamFormat(c.url),
      referer: c.behaviorHints?.proxyHeaders?.request?.Referer || "",
      user_agent: c.behaviorHints?.proxyHeaders?.request?.["User-Agent"] || "",
      // Legenda externa do addon, PT primeiro: fonte de reserva
      // em ingles/espanhol toca com legenda em portugues quando
      // o addon traz a faixa (dono 31/12 15:38).
      // Faixa propria do addon + legenda PT buscada nas outras
      // fontes do mesmo episodio quando esta nao tem legenda
      // nenhuma (queimada/dublado nao duplica -- dono 31/12 21:19).
      subtitles: subtitlesForSource(c, candidates)
        .sort((x, y) => (isPtLang(y.lang) ? 1 : 0)
          - (isPtLang(x.lang) ? 1 : 0)) })) };
}
/* Resolve proximo/anterior episodio do contexto atual (serie, anime
   e Hentai/Porn do +18 -- dono 31/12 18:52: "nao tem opcao de
   proximo ep no hentai": o play adulto nao montava contexto, entao
   o botao nativo, que ja existia gated em has_next, nunca aparecia).
   Adulto: fetchStreams do contexto revalida a sessao +18 (PIN) a
   cada episodio, adult:true nas opcoes de fonte (propaganda fora,
   PT primeiro) e watch marcado adult p/ nunca cair na home. */
async function resolveEpisodeDirection(direction) {
  const ctx = nativeEpisodeContext;
  if (!ctx) throw new Error("sem_serie");
  const idx = ctx.videos.findIndex(v =>
    String(v.id) === String(ctx.currentId));
  let target = null;
  if (direction === "next") {
    for (let i = idx + 1; i < ctx.videos.length; i++)
      if (epPlayable(ctx.videos[i])) { target = ctx.videos[i]; break; }
  } else {
    for (let i = idx - 1; i >= 0; i--)
      if (epPlayable(ctx.videos[i])) { target = ctx.videos[i]; break; }
  }
  if (!target) throw new Error(direction === "next"
    ? "sem_proximo_episodio" : "sem_episodio_anterior");
  const streams = await ctx.fetchStreams(target.id);
  const adult = !!ctx.adult;
  const langOpts = { anime: !adult && isAnimeMeta(ctx.meta), adult,
    episode: target.season ? { season: target.season,
      episode: target.episode,
      absolute: absoluteEpisodes(target.altIds || [target.id], target) }
      : null };
  const candidates = streamCandidates(streams || [], langOpts)
    .filter(c => detectStreamFormat(c.url, c.type) !== "embed");
  if (!candidates.length) throw new Error(
    (streams || []).length ? "sem_fonte_tocavel" : "sem_fonte_episodio");
  ctx.currentId = target.id;
  const episode = episodePayloadInfo(ctx, target.id);
  const watch = { key: `${adult ? "adulto:" : ""}${ctx.meta?.type || "series"}:${ctx.meta?.id || ""}:${target.id}`,
    title: ctx.meta?.name || "", label: episode?.label || "",
    poster: ctx.meta?.poster || "", type: ctx.meta?.type || "series",
    metaId: ctx.meta?.id || "", streamId: String(target.id),
    altIds: target.altIds || [String(target.id)],
    manifestUrl: ctx.manifestUrl || "", adult };
  // Pre-busca o seguinte: avancar de novo nao espera o addon.
  const after = ctx.videos[ctx.videos.indexOf(target) + 1];
  if (after && epPlayable(after)) ctx.fetchStreams(after.id).catch(() => {});
  return { ctx, target, streams, candidates, episode, watch, adult, langOpts };
}
if (typeof window !== "undefined")
window.MaxFlixNativeEpisodeRequest = async (direction) => {
  const bridge = nativePlayer();
  const mySeq = ++nativeEpisodeSeq;
  try {
    const r = await resolveEpisodeDirection(direction);
    if (mySeq !== nativeEpisodeSeq) return;
    currentNativeWatch = r.watch;
    pendingNativePlay = {
      box: document.querySelector(r.adult
        ? "#adult-player-body" : "#addon-player-body"),
      candidates: r.candidates, meta: { ...r.ctx.meta, type: "series" },
      episode: r.episode, watch: r.watch,
      adult: r.adult, moreStreams: null, retries: 0,
      langOpts: r.langOpts };
    const payload = buildAddonNativePayload(r.candidates, r.ctx.meta,
      r.episode, r.watch);
    if (bridge?.deliverEpisode) bridge.deliverEpisode(JSON.stringify(payload));
    else bridge?.play(JSON.stringify(payload));
  } catch (e) {
    if (mySeq !== nativeEpisodeSeq) return;
    bridge?.episodeError?.(JSON.stringify(
      { direction, error: String(e?.message || e) }));
  }
};
function playStreamCandidates(box, streams,
    { onPlaying, meta = null, moreStreams = null, episode = null,
      watch = null, adult = false } = {}) {
  const anime = !adult && isAnimeMeta(meta);
  const langOpts = { anime, adult,
    episode: episode?.season ? { season: episode.season,
      episode: episode.episode, absolute: episode.absolute || [] } : null };
  const candidates = streamCandidates(streams, langOpts);
  // Addon lento que responde depois: fonte PT dele entra na reserva
  // ja ordenada (dublado 1080p leve primeiro), sem reiniciar o que
  // esta tocando -- so a fila depois da fonte atual reordena.
  let morePending = !!moreStreams;
  let playIdx = 0;
  if (moreStreams) Promise.resolve(moreStreams).then((extra) => {
    const seen = new Set(candidates.map((c) => c.url));
    const fresh = streamCandidates(extra || [], langOpts)
      .filter(c => !seen.has(c.url));
    if (!fresh.length) return;
    const tail = candidates.splice(playIdx + 1);
    const merged = streamCandidates([...tail, ...fresh], langOpts);
    candidates.push(...merged);
  }).catch(() => {}).then(() => { morePending = false; });
  if (!candidates.length) {
    const soPropaganda = (streams || []).some(st => streamSlate(st, adult));
    box.innerHTML = soPropaganda
      ? "<p class='muted cine-player-msg'>As fontes deste título vieram só com propaganda (tela premium de poucos segundos), então não abrimos o player. Removemos este título do catálogo por enquanto — escolha outro título.</p>"
      : "<p class='muted cine-player-msg'>Nenhuma transmissão direta autorizada para este título agora. Tente de novo em alguns minutos ou escolha outro título.</p>";
    if (soPropaganda) {
      // So esconde depois que o addon lento tambem respondeu e
      // nenhuma fonte boa apareceu (dono 31/12 18:55: remover os
      // so-propaganda do catalogo). Fonte boa tardia limpa a marca
      // e toca, em vez de esconder titulo que tinha fonte.
      const hideMeta = { ...meta, id: meta?.id || watch?.metaId,
        name: meta?.name || meta?.title || watch?.title };
      const confirm = (all) => {
        if (streamCandidates(all || [], langOpts).length) {
          unmarkSlateHiddenTitle(hideMeta, adult);
          playStreamCandidates(box, all, { onPlaying, meta,
            episode, watch, adult });
          return;
        }
        if ((all || []).some(st => streamSlate(st, adult)))
          markSlateHiddenTitle(hideMeta, adult);
      };
      if (moreStreams)
        Promise.resolve(moreStreams).then(confirm).catch(() => confirm(streams));
      else confirm(streams);
    }
    return;
  }
  // Fonte boa existe: titulo nao fica escondido por deteccao velha.
  unmarkSlateHiddenTitle({ ...meta, id: meta?.id || watch?.metaId,
    name: meta?.name || meta?.title || watch?.title }, adult);
  const native = nativePlayer();
  const nativeCandidates = candidates.filter(c =>
    detectStreamFormat(c.url, c.type) !== "embed");
  if (native && nativeCandidates.length) {
    currentNativeWatch = watch;
    pendingNativePlay = { box, candidates: nativeCandidates, meta,
      episode, watch, adult, moreStreams, langOpts, retries: 0 };
    native.play(JSON.stringify(
      buildAddonNativePayload(nativeCandidates, meta, episode, watch)));
    box.innerHTML = "<p class='muted'>Tocando no player do app… volte para escolher outro título.</p>";
    onPlaying?.();
    return;
  }
  let idx = 0, fsTried = false, extWaited = false, extRetried = false;
  const extensionAtStart = !!extensionPlayer();
  box.classList.add("stream-player-box");
  // SEM tela cheia automática (pedido dele 30/12 21:20: "não deixe a tela
  // ficar enorme do nada retira essa opção"): o player abre por cima da
  // tela de informações, no mesmo tamanho dela. Tela cheia só se ele
  // clicar no botão "⛶ Tela cheia" (tryFullscreen só é chamado daí).
  const tryFullscreen = (v) => {
    if (fsTried || document.fullscreenElement) return;
    fsTried = true;
    const req = box.requestFullscreen?.bind(box)
      || box.webkitRequestFullscreen?.bind(box);
    const showBtn = () => box.querySelector("[data-stream-fs]")
      ?.classList.add("fs-fallback");
    if (req) { const r = req(); if (r?.catch) r.catch(showBtn); }
    else if (v?.webkitEnterFullscreen) { try { v.webkitEnterFullscreen(); } catch { showBtn(); } }
    else showBtn();
  };
  const failAll = async () => {
    // Ponte apareceu durante as tentativas: refaz sozinho pela
    // extensao antes de mostrar "Nao deu play".
    if (!extRetried && !extensionAtStart && await waitForExtension(700, true)) {
      extRetried = true; idx = 0; playIdx = 0; return attempt();
    }
    destroyUniversalEngine();
    box.innerHTML = `<div class="panel"><h3>Não deu play 😕</h3>
      <p class="muted">Tentamos ${candidates.length} fonte(s) autorizada(s) em todos
      os motores do player (Embed, HLS, DASH, MPEG-TS e nativo), direto e pelo
      servidor, e nenhuma tocou neste navegador. Pode ser fonte fora do ar, bloqueio do servidor da fonte
      ou formato incompatível. Tente de novo em alguns minutos ou escolha outro título.</p>
      <button class="btn" data-retry-stream>Tentar de novo</button></div>`;
    box.querySelector("[data-retry-stream]").onclick = async () => {
      // Tentar de novo ja com TODAS as fontes (inclusive addon lento
      // que chegou depois), nao so as que liberaram o play rapido.
      const todas = moreStreams
        ? await Promise.resolve(moreStreams).catch(() => streams)
        : streams;
      playStreamCandidates(box, todas.length ? todas : streams,
        { onPlaying, meta, episode, watch, adult });
    };
  };
  const attempt = () => {
    if (!extWaited && !extensionPlayer()) {
      extWaited = true;
      waitForExtension().then(() => attempt());
      return;
    }
    if (idx >= candidates.length) {
      // Fontes rapidas falharam mas addon lento ainda pode trazer
      // reserva: espera ele (prazo dele e 5s) antes do "Nao deu play".
      if (morePending) {
        box.innerHTML = cleanLoadingHTML("Buscando mais fontes autorizadas…");
        Promise.resolve(moreStreams).catch(() => [])
          .then(() => setTimeout(attempt, 0));
        return;
      }
      return failAll();
    }
    const stream = candidates[idx];
    let done = false;
    box.innerHTML = `<div class="player-wrap"><video controlsList="nodownload" oncontextmenu="return false" controls playsinline preload="auto"></video></div>
      <p class="fine">${esc(cleanPlayerTitle(meta?.title || meta?.name
        || stream.title || stream.name, "Transmissão"))}${streamAudioInfo(stream.title || stream.name)
        ? " · " + streamAudioInfo(stream.title || stream.name) : ""}</p>
      ${streamLoadingHTML(meta, stream.title || stream.name)}
      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
      ${episode?.has_next ? `<button class="outline small" data-next-episode
        aria-label="Próximo episódio${episode.next_label ? ": " + esc(episode.next_label) : ""}">⏭ Próximo episódio</button>` : ""}
      <button class="outline small fs-toggle" data-stream-fs aria-label="Tela cheia / diminuir tela">⛶ Tela cheia</button></div>`;
    const v = box.querySelector("video");
    // Legenda externa PT do addon ligada por padrao: fonte de
    // reserva em ingles/espanhol toca legendada em portugues
    // quando o addon traz a faixa (dono 31/12 15:38).
    const ptExtSub = subtitlesForSource(stream, candidates).find(s =>
      isPtLang(s.lang) && /^https?:\/\//.test(s.url || ""));
    if (ptExtSub) {
      const tr = document.createElement("track");
      tr.kind = "subtitles"; tr.srclang = "pt";
      tr.label = "Português"; tr.src = ptExtSub.url; tr.default = true;
      v.appendChild(tr);
      tr.addEventListener("load", () => {
        if (tr.track) tr.track.mode = "showing"; });
    }
    bindVideoProgress(v, watch);
    const isEmbed = detectStreamFormat(stream.url, stream.type) === "embed";
    if (!isEmbed) mountSeekBar(v); // embed: controles do fornecedor
    const status = box.querySelector("[data-stream-status]");
    bindStreamLoadingLogo(box, meta);
    const nextEpBtn = box.querySelector("[data-next-episode]");
    if (nextEpBtn) nextEpBtn.onclick = async () => {
      nextEpBtn.disabled = true;
      nextEpBtn.textContent = "⏭ Buscando próximo episódio…";
      try {
        const r = await resolveEpisodeDirection("next");
        destroyUniversalEngine();
        playStreamCandidates(box, r.streams,
          { onPlaying, meta: { ...r.ctx.meta, type: "series" },
            episode: r.episode, watch: r.watch, adult: r.adult });
      } catch {
        nextEpBtn.disabled = false;
        nextEpBtn.textContent = "⏭ Próximo episódio";
        toast("Não achei fonte tocável do próximo episódio agora.");
      }
    };
    const fsBtn = box.querySelector("[data-stream-fs]");
    const syncFsBtn = () => { if (!fsBtn.isConnected) return; const on = document.fullscreenElement === box;
      fsBtn.textContent = on ? "⤢ Diminuir tela" : "⛶ Tela cheia";
      fsBtn.classList.toggle("fs-exit", on); };
    document.addEventListener("fullscreenchange", syncFsBtn);
    fsBtn.onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else { fsTried = false; tryFullscreen(v); } };
    const next = (why) => {
      if (done) return; done = true; destroyUniversalEngine();
      console.warn("MAXFLIX fonte falhou", idx + 1, why);
      idx++; playIdx = idx; attempt();
    };
    // Propaganda de segundos no lugar do filme (31/12 17:21): duracao
    // curta demais nao toca nem fecha -- pula pra proxima fonte. Se
    // todas forem assim, cai no aviso do failAll sem fechar a ficha.
    if (!isEmbed) {
      const checkDur = () => {
        if (done || !Number.isFinite(v.duration)) return;
        if (isSlateDuration(v.duration, meta, episode, adult))
          next("propaganda-curta-" + Math.round(v.duration) + "s");
      };
      v.addEventListener("loadedmetadata", checkDur);
      v.addEventListener("durationchange", checkDur);
      v.addEventListener("ended", checkDur);
    }
    // Player universal: detecta formato e tenta os motores em cadeia
    // na mesma fonte antes de desistir dela. Rotas no PC, igual ao
    // APK: extensao (direto do PC) > direto > proxy assinado; fonte
    // HTTP ou que exige Referer/UA vai de proxy primeiro (direto
    // morre certo em mixed content/hotlink). Proxy busca em paralelo
    // p/ nao atrasar o play direto.
    if (isEmbed) {
      // Iframe oficial so agora, no clique; bloqueou/nao carregou,
      // tenta a proxima fonte (HLS/DASH/MP4) sem travar no embed.
      attachPlayer(v, stream.url, "embed", null, {
        timeoutMs: 15000,
        title: cleanPlayerTitle(meta?.title || meta?.name
          || stream.title || stream.name, "Transmissão"),
      }).then(() => { if (!done) { status.remove(); onPlaying?.(); } })
        .catch(() => next("embed-bloqueado-ou-fora"));
      return;
    }
    const useExt = !!extensionPlayer();
    const needsProxyFirst = !useExt && (/^http:\/\//i.test(stream.url)
      || !!stream.behaviorHints?.proxyHeaders?.request);
    const proxyPromise = addonProxyUrl(stream);
    const startAttach = (firstUrl, fallbackUrl, viaExtension) =>
    attachPlayer(v, firstUrl, detectStreamFormat(stream.url), fallbackUrl, {
      useExtension: viaExtension, extensionUrl: stream.url,
      headers: {
        referer: stream.behaviorHints?.proxyHeaders?.request?.Referer || "",
        userAgent: stream.behaviorHints?.proxyHeaders?.request?.["User-Agent"] || "",
      },
      // Com outra fonte esperando, fonte morta troca em 10s; sozinha
      // ganha 20s. Rota direta com proxy de reserva: 6s e troca.
      timeoutMs: candidates.length > 1 ? 10000 : 20000,
      firstTimeoutMs: fallbackUrl && !needsProxyFirst ? 6000 : undefined,
      onFatal: () => next("caiu-depois-de-tocar"),
    }).then(() => {
      if (done) return;
      status.remove(); onPlaying?.();
    }).catch((err) => next("universal-" +
      (err?.diagnosis?.kind || "erro")));
    if (needsProxyFirst) {
      proxyPromise.then((proxyUrl) => {
        if (done) return;
        if (proxyUrl) startAttach(proxyUrl,
          /^https:\/\//i.test(stream.url) ? stream.url : null, false);
        else startAttach(stream.url, null, false);
      });
    } else {
      // Fila automatica tambem no filme/serie/anime: extensao ->
      // proxy assinado -> direto HTTPS, sem escolher rota.
      startAttach(stream.url, [proxyPromise,
        useExt && /^https:/i.test(stream.url) ? stream.url : null]
        .filter(Boolean), useExt);
    }
  };
  attempt();
}
/* Busca nos addons: catálogo com extra "search" no manifest é consultado
   no endpoint de busca do próprio addon (/catalog/tipo/id/search=...json);
   sem busca própria, filtra os títulos do catálogo já carregado. Manifest
   e catálogos ficam em cache na página p/ não baixar tudo a cada letra. */
let addonCatalogSeq = 0, addonCatalogAbort = null;
// Cache com dedupe de requisicao em voo + TTL 5min: digitar nao
// dispara a mesma busca varias vezes nem baixa manifest repetido.
const addonManifestCache = new Map(), addonMetasCache = new Map();
const ADDON_CACHE_TTL = 5 * 60 * 1000;
function addonCached(cache, key, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ADDON_CACHE_TTL) return hit.promise;
  const promise = load().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { at: Date.now(), promise });
  if (cache.size > 120) cache.delete(cache.keys().next().value);
  return promise;
}
async function addonManifest(a, signal) {
  return addonCached(addonManifestCache, a.manifestUrl,
    () => addonFetch(a, "/manifest.json", signal));
}
async function addonMetas(a, c, query, genreExtra = "", signal) {
  const supportsSearch = (c.extra || []).some(e => e && e.name === "search")
    || (c.extraSupported || []).includes("search");
  const key = [a.manifestUrl, c.type, c.id, query && supportsSearch ? "q:" + query.toLowerCase() : "",
    genreExtra ? "g:" + genreExtra : ""].join("|");
  const path = query && supportsSearch
    ? `/catalog/${c.type}/${encodeURIComponent(c.id)}/search=${encodeURIComponent(query)}.json`
    : genreExtra
    ? `/catalog/${c.type}/${encodeURIComponent(c.id)}/genre=${encodeURIComponent(genreExtra)}.json`
    : `/catalog/${c.type}/${encodeURIComponent(c.id)}.json`;
  // Sem o signal de quem chamou: a promessa fica em cache e o abort de
  // uma pesquisa envenenava a próxima (mesma chave = promessa abortada,
  // catálogo pulado e busca sem resultado). O timeout de 8s do
  // addonFetch continua valendo; render velho é barrado pelo seq.
  let metas = await addonCached(addonMetasCache, key,
    async () => (await addonFetch(a, path)).metas || []);
  if (query && !supportsSearch)
    metas = metas.filter(m => searchScore(m.name, query) >= 0);
  return metas;
}
/* Ordenação dos catálogos dos addons: nota (imdbRating), ano
   (releaseInfo/year) e título. "Mais populares" = ordem original do
   catálogo do addon (é a ordem de popularidade dele). Sem nota/ano vai
   para o fim, nunca na frente. */
const metaYear = (m) => { const y = String(m.releaseInfo || m.year || "").match(/(19|20)\d{2}/);
  return y ? Number(y[0]) : null; };
const metaRating = (m) => { const r = parseFloat(m.imdbRating); return Number.isFinite(r) ? r : null; };
const metaReleaseTime = (m) => {
  const t = Date.parse(m.released || m.releaseDate || m.release_date || m.first_air_date || "");
  if (Number.isFinite(t)) return t;
  const y = metaYear(m); return y ? Date.UTC(y, 0, 1) : null; };
function sortMetas(metas, sort) {
  if (!sort || sort === "pop") return metas;
  return [...metas].sort((a, b) =>
    sort === "rating" ? ((metaRating(b) ?? -1) - (metaRating(a) ?? -1))
      || ((metaYear(b) ?? -1) - (metaYear(a) ?? -1))
    : sort === "year" ? ((metaReleaseTime(b) ?? -1) - (metaReleaseTime(a) ?? -1))
      || ((metaRating(b) ?? -1) - (metaRating(a) ?? -1))
      || String(a.name || "").localeCompare(String(b.name || ""), "pt-BR")
    : String(a.name || "").localeCompare(String(b.name || ""), "pt-BR"));
}
/* Relevancia da busca (dono 31/12 16:22: digitou "tokyo reven" e
   Tokyo Revengers nao apareceu — catalogos com extra "search" que
   ignoram a busca devolviam populares/recentes e a ordenacao por ano
   enterrava o titulo certo). Pesquisando, so entra titulo que casa
   com TODAS as palavras digitadas (prefixo de palavra vale: "reven"
   casa "Revengers") e quem casa melhor vem primeiro, ano depois. */
const searchScore = (name, query) => {
  const n = normTitle(name), q = normTitle(query);
  if (!n || !q) return -1;
  if (n === q) return 100;
  if (n.startsWith(q)) return 90;
  if (n.includes(q)) return 80;
  const words = n.split(" "), tokens = q.split(" ");
  if (tokens.every(t => words.some(w => w.startsWith(t)))) return 70;
  if (tokens.every(t => n.includes(t))) return 60;
  return -1;
};
const sortBySearch = (metas, query, sort) => [...metas].sort((a, b) =>
  (searchScore(b.name, query) - searchScore(a.name, query))
  || ((metaReleaseTime(b) ?? -1) - (metaReleaseTime(a) ?? -1))
  || ((metaRating(b) ?? -1) - (metaRating(a) ?? -1)));
/* Genero do chip (pt-BR, vitrine TMDB) -> nomes que os addons usam no
   extra "genre" e nas metas (Cinemeta/Stremio: ingles). Sem isso o
   chip Animacao nao casava com "Animation" e o catalogo nao trocava. */
const GENRE_EN = { "Ação":["Action"], "Aventura":["Adventure"], "Animação":["Animation"],
  "Comédia":["Comedy"], "Crime":["Crime"], "Documentário":["Documentary"], "Drama":["Drama"],
  "Família":["Family"], "Fantasia":["Fantasy"], "História":["History"], "Terror":["Horror"],
  "Música":["Music"], "Mistério":["Mystery"], "Romance":["Romance"],
  "Ficção científica":["Science Fiction", "Sci-Fi"], "Cinema TV":["TV Movie"],
  "Suspense":["Thriller"], "Guerra":["War"], "Faroeste":["Western"],
  "Ação e Aventura":["Action & Adventure", "Action"],
  "Infantil":["Kids", "Family"], "Notícias":["News"], "Reality":["Reality", "Reality-TV"],
  "Ficção e Fantasia":["Sci-Fi & Fantasy", "Sci-Fi"], "Novela":["Soap"],
  "Talk Show":["Talk", "Talk-Show"], "Guerra e Política":["War & Politics", "War"] };
const genreNames = (g) => [g, ...(GENRE_EN[g] || [])].filter(Boolean);
const metaHasGenre = (m, wanted) => (m.genres || []).some(x =>
  wanted.some(w => normTitle(x) === normTitle(w)));
const CINEMETA_SEARCH = { name: "Busca de títulos", searchOnly: true, enabled: true,
  rightsConfirmed: true, plans: [],
  manifestUrl: "https://v3-cinemeta.strem.io/manifest.json" };
/* Capa de verdade nos cards (dono 31/12 22:03, busca "deadpool"):
   muito titulo de addon/Cinemeta vem com poster metahub que responde
   404 (fan film/obscuro) e o card caia no placeholder colorido.
   Sem travar a grade: card renderiza na hora e, se a capa faltar ou
   quebrar, busca capa real atras (Cinemeta meta pelo id IMDb ->
   TMDB com chave licenciada -> TVMaze serie -> Kitsu anime ->
   Wikipedia), com cache no aparelho e fila curta so p/ card visivel.
   Placeholder colorido so como ultimo recurso. Adulto nunca entra
   aqui (so catalogo geral Filmes/Series/Animes/busca). */
const posterLookupCache = new Map();
const posterLookupQueue = [];
let posterLookupActive = 0;
function posterCacheRead() {
  try { return JSON.parse(localStorage.getItem("maxflix_poster_cache_v1") || "{}"); }
  catch { return {}; }
}
function posterCacheWrite(key, url) {
  try {
    const c = posterCacheRead();
    c[key] = { url: url || "", ts: Date.now() };
    const keys = Object.keys(c);
    if (keys.length > 600) keys.sort((a, b) => c[a].ts - c[b].ts)
      .slice(0, keys.length - 600).forEach(k => delete c[k]);
    localStorage.setItem("maxflix_poster_cache_v1", JSON.stringify(c));
  } catch { /* cache e otimizacao */ }
}
window.__maxflixPosterNext = (img) => {
  let alts = [];
  try { alts = JSON.parse(decodeURIComponent(img.dataset.alts || "[]")); } catch {}
  const next = alts.find(u => u && u !== img.src);
  if (next) { img.dataset.alts = encodeURIComponent(
      JSON.stringify(alts.filter(u => u !== next)));
    img.src = next; return; }
  const box = img.closest("[data-poster-lookup]");
  img.remove();
  if (box) queuePosterLookup(box);
};
function posterArtMeta(m, type, anime = false, extraUrls = []) {
  const clean = String(m.name || "").replace(
    /\s*[-–(]\s*(dublado|legendado|dual\s*áudio)[)]?\s*$/i, "");
  const year = metaYear(m) || "";
  const lookup = encodeURIComponent(JSON.stringify(
    { id: String(m.id || ""), type, anime: !!anime, name: clean, year }));
  return posterArt(clean, m.poster, m.background, m.logo, ...extraUrls)
    .replace('<div class="poster-art poster-fallback"',
      `<div class="poster-art poster-fallback" data-poster-lookup="${esc(lookup)}"`);
}
async function posterFetchJson(url, ms = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}
const posterUrlOk = (u) => typeof u === "string" && /^https?:\/\//i.test(u) ? u : "";
async function findRealPoster({ id, type, anime, name, year }) {
  const tt = /^tt\d+$/.test(id) ? id : "";
  const tried = new Set();
  const pick = (...urls) => urls.map(posterUrlOk).find(u => u && !tried.has(u)) || "";
  // 1) Cinemeta meta pelo id IMDb: poster/background/logo reais
  //    (background costuma vir da Amazon mesmo sem poster metahub).
  if (tt) {
    const d = await posterFetchJson(
      `https://v3-cinemeta.strem.io/meta/${type === "movie" ? "movie" : "series"}/${tt}.json`);
    const m = d?.meta || {};
    // Poster metahub do catalogo ja quebrou neste card: so aceita
    // metahub se for outro caminho (background/logo), nao o mesmo.
    const found = pick(
      m.poster && !/images\.metahub\.space\/poster\//.test(m.poster) ? m.poster : "",
      m.background, m.logo,
      m.poster);
    if (found) return found;
  }
  // 2) TMDB (so com chave licenciada do admin, igual ao resto).
  if (tmdbKey() && tmdbLicensed()) {
    try {
      if (tt) {
        const d = await tmdbFetch(`/find/${tt}`, { external_source: "imdb_id" });
        const hit = [...(d.movie_results || []), ...(d.tv_results || [])][0];
        if (hit?.poster_path) return TMDB_IMG + "w342" + hit.poster_path;
      }
      const d = await tmdbFetch(type === "movie" ? "/search/movie" : "/search/tv",
        { query: name, ...(year ? (type === "movie"
          ? { primary_release_year: year } : { first_air_date_year: year }) : {}) });
      const hit = (d.results || []).find(x => x.poster_path &&
        normTitle(x.title || x.name) === normTitle(name)) ||
        (d.results || []).find(x => x.poster_path &&
          normTitle(x.original_title || x.original_name) === normTitle(name));
      if (hit) return TMDB_IMG + "w342" + hit.poster_path;
    } catch { /* segue pras outras fontes */ }
  }
  // 3) TVMaze (serie/anime): lookup por IMDb ou nome exato.
  if (type !== "movie") {
    const d = tt
      ? await posterFetchJson(`https://api.tvmaze.com/lookup/shows?imdb=${tt}`)
      : await posterFetchJson("https://api.tvmaze.com/singlesearch/shows?q=" +
          encodeURIComponent(name));
    const found = pick(d?.image?.original, d?.image?.medium);
    if (found && (tt || normTitle(d.name) === normTitle(name))) return found;
  }
  // 4) Kitsu (anime): capa oficial, titulo tem que casar.
  if (anime) {
    const d = await posterFetchJson(
      "https://kitsu.io/api/edge/anime?page[limit]=5&filter[text]=" +
      encodeURIComponent(name));
    for (const x of d?.data || []) {
      const a = x.attributes || {};
      const titles = [a.canonicalTitle, a.titles?.en, a.titles?.en_jp]
        .filter(Boolean).map(normTitle);
      if (!titles.includes(normTitle(name))) continue;
      const found = pick(a.posterImage?.large, a.posterImage?.medium,
        a.posterImage?.original, a.coverImage?.large);
      if (found) return found;
    }
  }
  // 5) Wikipedia pt -> en: miniatura da pagina do titulo exato.
  for (const lang of ["pt", "en"]) {
    const d = await posterFetchJson(`https://${lang}.wikipedia.org/w/api.php?` +
      new URLSearchParams({ action: "query", format: "json", origin: "*",
        generator: "search", gsrsearch: name, gsrlimit: "5",
        prop: "pageimages", piprop: "thumbnail", pithumbsize: "500" }));
    for (const page of Object.values(d?.query?.pages || {})) {
      const base = normTitle(String(page.title || "")
        .replace(/\s*\((filme|film|serie|series|anime)[^)]*\)\s*$/i, ""));
      if (base === normTitle(name) && page.thumbnail?.source)
        return page.thumbnail.source;
    }
  }
  return "";
}
function queuePosterLookup(box) {
  if (!box || box.dataset.posterDone) return;
  box.dataset.posterDone = "1";
  posterLookupQueue.push(box);
  pumpPosterQueue();
}
function pumpPosterQueue() {
  while (posterLookupActive < 4 && posterLookupQueue.length) {
    const box = posterLookupQueue.shift();
    if (!box.isConnected) continue;
    posterLookupActive++;
    enrichPoster(box).finally(() => {
      posterLookupActive--; pumpPosterQueue(); });
  }
}
async function enrichPoster(box) {
  let info = null;
  try { info = JSON.parse(decodeURIComponent(box.dataset.posterLookup)); }
  catch { return; }
  const key = `${info.type}|${info.id || normTitle(info.name)}|${info.year || ""}`;
  let url = posterLookupCache.get(key);
  if (url === undefined) {
    const cached = posterCacheRead()[key];
    const fresh = cached && Date.now() - cached.ts <
      (cached.url ? 30 : 3) * 864e5;
    if (fresh) url = cached.url;
    else {
      url = await findRealPoster(info).catch(() => "");
      posterCacheWrite(key, url);
    }
    posterLookupCache.set(key, url);
  }
  if (!url || !box.isConnected || box.querySelector("img")) return;
  const img = document.createElement("img");
  img.alt = "Capa de " + info.name;
  img.loading = "lazy"; img.decoding = "async";
  img.onerror = () => img.remove();
  img.src = url;
  box.appendChild(img);
}
let posterObserver = null;
function enhancePosterArt(root) {
  const boxes = [...(root?.querySelectorAll?.("[data-poster-lookup]") || [])];
  if (!boxes.length) return;
  if (!("IntersectionObserver" in window)) {
    boxes.forEach(b => { if (!b.querySelector("img")) queuePosterLookup(b); });
    return;
  }
  posterObserver ||= new IntersectionObserver((entries) => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      posterObserver.unobserve(en.target);
      const img = en.target.querySelector("img");
      if (!img) queuePosterLookup(en.target);
      else if (img.complete && !img.naturalWidth)
        window.__maxflixPosterNext(img);
      // img carregando: onerror cuida se quebrar.
    });
  }, { rootMargin: "400px" });
  boxes.forEach(b => posterObserver.observe(b));
}
async function mountAddonCatalog(type, query = "", sort = "pop", anime = false, genre = "Todos") {
  const slot = $("#addon-catalog"); if (!slot) return;
  const seq = ++addonCatalogSeq;
  addonCatalogAbort?.abort(); // cancela a pesquisa anterior
  addonCatalogAbort = new AbortController();
  const signal = addonCatalogAbort.signal;
  const searching = String(query || "").trim().length >= 2;
  const q = searching ? String(query).trim() : "";
  // Pagina do genero (chip Animacao/Acao/... igual Animes): catalogos
  // filtrados pelo genero, grade unica e cabecalho proprio na hora.
  const genreMode = !searching && (anime || (genre && genre !== "Todos"));
  const genreLabel = anime
    ? (genre && genre !== "Todos" ? "Animes · " + genre : "Animes") : genre;
  const animeGenre = anime && genre && genre !== "Todos"
    ? genreNames(genre) : null;
  const wanted = anime ? ["Animation", "Animação", "Anime"] : genreNames(genre);
  // Cabeçalho ANTES de carregar os addons (print dele 30/12 21:49, site:
  // digitou "Dragon ball" em Séries e a tela seguiu "Catálogos dos
  // addons" com os populares — parecia que pesquisar não fazia nada).
  // Quem digita vê "Resultados para ..." na hora; resultado entra atrás.
  if (searching) slot.innerHTML =
    `<h3 style="margin-top:24px">Resultados para “${esc(q)}”${sort === "year" ? " · lançamento: mais novo → mais antigo" : ""}</h3>
      <div id="addon-rails"><p class="muted">Pesquisando…</p></div>`;
  else if (genreMode) slot.innerHTML =
    `<h3 style="margin-top:36px">${esc(genreLabel)}</h3>
      <div id="addon-rails"><p class="muted">Carregando ${esc(genreLabel)}…</p></div>`;
  // Addon adulto nunca entra no catalogo geral (dono 31/12 21:32:
  // aviso "Porn Tube: catalogo indisponivel" vazava na guia de
  // Series acima dos banners; adulto so na area +18 com PIN).
  let addons = (await loadAddons()).filter(a => a.enabled
    && !isAdultAddonConfig(a));
  if (seq !== addonCatalogSeq || !slot.isConnected) return;
  // Pesquisando, entra a busca de títulos do Cinemeta (catálogo oficial
  // de metadados do Stremio, com busca própria): é ela que acha qualquer
  // filme/série pelo nome. Reprodução continua só nos addons autorizados.
  if ((searching || genreMode) && !addons.some(a => a.manifestUrl === CINEMETA_SEARCH.manifestUrl))
    addons = [CINEMETA_SEARCH, ...addons];
  if (!addons.length) { slot.innerHTML = ""; return; }
  slot.innerHTML = searching
    ? `<h3 style="margin-top:24px">Resultados para “${esc(q)}”${sort === "year" ? " · lançamento: mais novo → mais antigo" : ""}</h3>
      <div id="addon-rails"><p class="muted">Pesquisando…</p></div>`
    : genreMode
    ? `<h3 style="margin-top:36px">${esc(genreLabel)}</h3>
      <p class="muted">${anime ? "Animes e animação" : esc(genreLabel)} dos catálogos dos addons. Assistir só com autorização, plano permitido e assinatura ativa.</p>
      <div id="addon-rails"><p class="muted">Carregando ${esc(genreLabel)}…</p></div>`
    : `<h3 style="margin-top:36px">Catálogos dos addons</h3>
      <p class="muted">Capas e sinopses dos addons ativados. Assistir só com autorização, plano permitido e assinatura ativa.</p>
      <div id="addon-rails"><p class="muted">Carregando catálogos…</p></div>`;
  const rails = $("#addon-rails");
  const parts = new Array(addons.length).fill("");
  let done = 0;
  // Guia Animes e busca: titulo parecido dublado/legendado e o mesmo
  // titulo de varios addons viram UM card vinculado (dono 15:34).
  const mergeMode = anime || searching;
  const linkedEntries = [];
  const linkedHtml = () => {
    const groups = linkMetas(linkedEntries);
    if (!groups.length) return "";
    const ordered = searching
      ? sortBySearch(groups.map(g => g.primary.meta), q, sort)
          .map(m => groups.find(g => g.primary.meta === m))
      : sort === "pop" ? groups
      : sortMetas(groups.map(g => g.primary.meta), sort)
          .map(m => groups.find(g => g.primary.meta === m));
    return `<div class="show-grid">` + ordered.map(g => {
      const e = g.primary, m = e.meta, a = e.addon;
      const cleanName = String(m.name || "").replace(/\s*[-–(]\s*(dublado|legendado|dual\s*áudio)[)]?\s*$/i, "");
      const variant = g.variants.size > 1 ? "Dublado + Legendado"
        : g.variants.has("dublado") ? "Dublado"
        : g.variants.has("legendado") ? "Legendado" : "";
      const alts = g.alts.filter(x => !(x.addon.manifestUrl === a.manifestUrl
        && String(x.meta.id) === String(m.id)));
      return `<button class="poster" title="${esc(cleanName)}" data-addon-meta="${esc(a.manifestUrl)}|${esc(e.type)}|${esc(m.id)}"${
        alts.length ? ` data-alt-metas="${esc(encodeURIComponent(JSON.stringify(
          alts.map(x => ({ u: x.addon.manifestUrl, t: x.type, id: x.meta.id }))))) }"` : ""}>
        ${posterArtMeta(m, e.type, anime,
          g.alts.flatMap(x => [x.meta.poster, x.meta.background, x.meta.logo]))}
        <div class="poster-meta"><b>${esc(cleanName || "Sem título")}</b>
        <small>${esc(m.releaseInfo || m.year || "")}${m.imdbRating ? " · ★ " + esc(m.imdbRating) : ""}${variant ? " · " + variant : ""}</small></div>
        ${!a.searchOnly && addonBlockReason(a) ? '<span class="lock">🔒</span>' : ""}</button>`;
    }).join("") + "</div>";
  };
  const render = () => {
    if (seq !== addonCatalogSeq || !rails.isConnected) return;
    const html = mergeMode ? linkedHtml() : parts.join("");
    rails.innerHTML = html || (done < addons.length
      ? `<p class="muted">${searching ? "Pesquisando…" : "Carregando catálogos…"}</p>`
      : searching
        ? `<p class="muted">Nenhum título com “${esc(q)}” nesta guia. Se for filme, tente na guia Filmes; se for série, na guia Séries.</p>`
        : genreMode
        ? `<p class="muted">Nenhum título de ${esc(genreLabel)} encontrado nos addons agora.</p>`
        : "<p class='muted'>Nenhum catálogo de addon para esta guia.</p>");
    bindAddonMetaButtons(rails, addons);
    enhancePosterArt(rails);
  };
  // Todos os addons ao mesmo tempo, resultado aparece conforme chega:
  // antes era um por vez e um addon lento/morto travava a busca inteira.
  await Promise.all(addons.map(async (a, ai) => {
    try {
      const manifest = await addonManifest(a);
      if (manifest.behaviorHints?.adult === true ||
          isAdultText(adultAddonContext(a, manifest))) { done++; render(); return; }
      const isAnimeCat = (c) => /anime|anima/i.test(String(c.id || "") + " " + String(c.name || ""));
      const hasAnimationGenre = (c) => (c.extra || []).some(e => e && e.name === "genre"
        && (e.options || []).includes("Animation"));
      // Opcao exata do extra "genre" deste catalogo p/ o genero do chip
      // (casa pt-BR e ingles, sem acento/caixa); "" se nao oferece.
      const genreOption = (c) => {
        const opts = ((c.extra || []).find(e => e && e.name === "genre") || {}).options || [];
        for (const w of wanted) { const hit = opts.find(o => normTitle(o) === normTitle(w));
          if (hit) return hit; }
        return ""; };
      let cats = (manifest.catalogs || []).filter(c =>
        !isAdultText(adultAddonContext(a, manifest, c)) &&
        (type === "movie" ? c.type === "movie" : c.type === "series"));
      if (anime) {
        // Guia Animes: catálogo de anime do addon ou catálogo com gênero
        // Animation (Cinemeta). Catálogo comum não entra aqui.
        cats = cats.filter(c => isAnimeCat(c) || hasAnimationGenre(c))
          .sort((x, y) => Number(isAnimeCat(y)) - Number(isAnimeCat(x)))
          .slice(0, 3);
      } else {
        cats = cats.sort((x, y) => searching
          ? Number((y.extra || []).some(e => e && e.name === "search"))
            - Number((x.extra || []).some(e => e && e.name === "search")) : 0)
          .slice(0, searching ? 8 : 3);
      }
      const seenMeta = new Set();
      // Catalogos do mesmo addon em PARALELO (antes um atras do outro:
      // na busca, ate 8 catalogos x espera de cada um). Ordem na tela
      // continua a dos catalogos (sub[ci]), resultado entra conforme
      // chega, sem o lento segurar os rapidos.
      const sub = new Array(cats.length).fill("");
      await Promise.all(cats.map(async (c, ci) => {
        let metas = [];
        const genreExtra = genreMode && !(anime && isAnimeCat(c)) ? genreOption(c) : "";
        try { metas = await addonMetas(a, c, q, genreExtra, signal); } catch { return; }
        metas = metas.filter(m => m.name && String(m.name).trim()
          && !isAdultMeta(m, adultAddonContext(a, manifest, c))
          && !isSlateHiddenTitle(m, c.type)
          && titleKidsOk(m.genres)).filter(m => {
          const k = String(m.id || m.name || "").toLowerCase();
          if (!k || seenMeta.has(k)) return false; seenMeta.add(k); return true;
        });
        // Catalogo sem extra genre: filtra pelas metas (genero declarado
        // nelas). Sem genero declarado sai — mostrar popular fora do
        // genero era o bug; melhor vazio honesto que pagina errada.
        if (genreMode && !genreExtra && !(anime && isAnimeCat(c)))
          metas = metas.filter(m => metaHasGenre(m, wanted));
        // Categoria dentro da guia Animes (Romance, Acao...): filtra
        // pelo genero declarado; hentai/adulto ja saiu nos filtros.
        if (animeGenre && !searching)
          metas = metas.filter(m => metaHasGenre(m, animeGenre));
        // Busca: fora titulo sem relacao com o digitado (addon que
        // ignora o search devolve popular e poluia a tela); relevancia
        // primeiro, ordenacao escolhida dentro do mesmo nivel.
        if (searching) metas = sortBySearch(
          metas.filter(m => searchScore(m.name, q) >= 0), q, sort);
        else metas = sortMetas(metas, sort);
        // Ordena ANTES de cortar: melhor nota/recente de verdade na frente.
        metas = metas.slice(0, searching || genreMode ? 60 : 30);
        if (!metas.length) return;
        if (mergeMode) {
          metas.forEach(m => linkedEntries.push({ addon: a, type: c.type, meta: m }));
          render(); return;
        }
        sub[ci] = `<h4>${esc(a.name)}${searching ? "" : genreMode ? " · " + esc(genreLabel) : " · " + esc(c.name || c.id)}</h4><div class="${searching || genreMode ? "show-grid" : "rail"}">` +
          metas.map(m => `<button class="poster" title="${esc(m.name || "")}" data-addon-meta="${esc(a.manifestUrl)}|${esc(c.type)}|${esc(m.id)}">
            ${posterArtMeta(m, c.type, anime)}
            <div class="poster-meta"><b>${esc(m.name || "Sem título")}</b>
            <small>${esc(m.releaseInfo || m.year || "")}${m.imdbRating ? " · ★ " + esc(m.imdbRating) : ""}</small></div>
            ${!a.searchOnly && addonBlockReason(a) ? '<span class="lock">🔒</span>' : ""}</button>`).join("") + "</div>";
        parts[ai] = sub.join("");
        render();
      }));
    } catch { if (!searching) parts[ai] += `<p class="muted">${esc(a.name)}: catálogo indisponível agora.</p>`; }
    done++; render();
  }));
  render();
}
/* Elenco com fotinha (dono 31/12 15:23, referencia Saimo): foto redonda,
   nome do ator e personagem embaixo da ficha, rolando pra baixo pra ver.
   Fonte: metadados que ja vem na ficha (app_extras.cast do Cinemeta,
   people/cast de addon, credits do TMDB); se a ficha veio so com nomes,
   busca a foto no Cinemeta pelo id IMDb, sem travar a abertura. */
function normalizeCast(m) {
  const byName = new Map();
  const add = (name, character, photo) => {
    name = String(name || "").trim(); if (!name) return;
    let pic = String(photo || "").trim();
    if (pic && !/^https?:\/\//i.test(pic)) pic = TMDB_IMG + "w185" + pic;
    const k = normTitle(name), old = byName.get(k);
    if (!old) byName.set(k, { name, character: String(character || "").trim(), photo: pic });
    else { if (!old.character && character) old.character = String(character).trim();
      if (!old.photo && pic) old.photo = pic; }
  };
  const fromList = (list) => (Array.isArray(list) ? list : []).forEach(c => {
    if (typeof c === "string") add(c);
    else if (c) add(c.name, c.character || c.role_name,
      c.photo || c.profile || c.image || c.profile_path); });
  fromList(m?.app_extras?.cast);
  fromList((m?.people || []).filter(p => !p?.role || p.role === "actor"));
  fromList(m?.credits?.cast);
  fromList(m?.cast);
  return [...byName.values()].slice(0, 20);
}
function castSectionHtml(list) {
  if (!list?.length) return "";
  return `<section class="cine-cast"><h3>Elenco</h3><div class="cine-cast-row">${
    list.map(c => `<figure class="cine-cast-item">
      <span class="cine-cast-photo"><i>${esc(c.name.trim()[0] || "?")}</i>${
        c.photo ? `<img src="${esc(c.photo)}" alt="Foto de ${esc(c.name)}" loading="lazy" decoding="async" onerror="this.remove()">` : ""}</span>
      <figcaption><b>${esc(c.name)}</b>${
        c.character ? `<small>${esc(c.character)}</small>` : ""}</figcaption>
    </figure>`).join("")}</div></section>`;
}
/* Ficha bonita (dono 31/12 15:25, nivel da referencia): genero em
   portugues, classificacao so se o metadado trouxer, direcao/roteiro/
   producao em linha, Favoritar/Ja vi guardados neste aparelho e
   sinopse em ingles traduzida (cache local, original se falhar). */
const GENRE_PT = Object.fromEntries(Object.entries(GENRE_EN)
  .flatMap(([pt, ens]) => ens.map(en => [normTitle(en), pt])));
const genrePt = (g) => GENRE_PT[normTitle(g)] || g;
const certOf = (m) => String(m?.certification || m?.ageRating || m?.rating_age ||
  (m?.links || []).find(l => l?.category === "certification")?.name || "").trim();
const creditLine = (label, list) => {
  const names = (Array.isArray(list) ? list : [list])
    .map(x => typeof x === "string" ? x : x?.name).filter(Boolean).slice(0, 4);
  return names.length ? `<p class="cine-credit"><b>${label}:</b> ${esc(names.join(", "))}</p>` : "";
};
const titleMark = (kind, key) => {
  try { return JSON.parse(localStorage.getItem("maxflix_title_" + kind) || "[]").includes(key); }
  catch { return false; } };
function toggleTitleMark(kind, key, btn) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem("maxflix_title_" + kind) || "[]"); } catch {}
  const on = !list.includes(key);
  list = on ? [...list, key] : list.filter(x => x !== key);
  safeSetLocal("maxflix_title_" + kind, JSON.stringify(list.slice(-500)));
  btn.classList.toggle("on", on);
  btn.innerHTML = kind === "favs" ? (on ? "★ Favorito" : "☆ Favoritar")
    : (on ? "✓ Já vi" : "○ Já vi");
  toast(on ? (kind === "favs" ? "★ Nos favoritos deste aparelho" : "✓ Marcado como já vi")
    : "Marca removida");
}
async function fillSynopsisPt(el, text) {
  const t = String(text || "").trim(); if (!el || t.length < 40) return;
  const en = (t.match(/\b(the|and|of|to|in|is|with|from|their|when|who)\b/gi) || []).length;
  const pt = (t.match(/\b(de|da|do|e|em|que|com|para|uma|seu|sua)\b/gi) || []).length;
  if (en <= pt) return; // ja parece portugues
  const cacheKey = "maxflix_syn_" + normTitle(t).slice(0, 80);
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) { if (el.isConnected) el.textContent = cached; return; }
    const r = await fetch("https://api.mymemory.translated.net/get?q=" +
      encodeURIComponent(t.slice(0, 480)) + "&langpair=en|pt-BR");
    const d = await r.json();
    const out = String(d?.responseData?.translatedText || "").trim();
    if (out && normTitle(out) !== normTitle(t)) {
      safeSetLocal(cacheKey, out);
      if (el.isConnected) el.textContent = out;
    }
  } catch { /* sem traducao: fica a sinopse original */ }
}
/* Foto do elenco quando a ficha so traz nomes (dono 31/12 16:27,
   Harry Potter so com letras): o Cinemeta devolve cast so com nome,
   sem foto. Busca a foto pelo nome exato no TVmaze (publico, sem
   chave), com cache neste aparelho; nome diferente nao entra, pra
   nao por foto de outra pessoa. Sem foto la, fica a letra. */
async function castPhotoByName(name) {
  const key = "maxflix_cast_photo_" + normTitle(name);
  try {
    const cached = localStorage.getItem(key);
    if (cached !== null) return cached;
  } catch {}
  let photo = "";
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch("https://api.tvmaze.com/search/people?q=" +
      encodeURIComponent(name), { signal: ctl.signal });
    clearTimeout(timer);
    const hits = r.ok ? await r.json() : [];
    const hit = (Array.isArray(hits) ? hits : []).find(h =>
      normTitle(h?.person?.name) === normTitle(name) && h?.person?.image?.medium);
    photo = hit?.person?.image?.medium || "";
  } catch { /* sem foto: fica a letra */ }
  try { safeSetLocal(key, photo); } catch {}
  return photo;
}
async function fillCastPhotos(slot, mtype, id, current) {
  if (!slot) return;
  let list = Array.isArray(current) ? current : [];
  try {
    if (/^tt\d+/.test(String(id || ""))) {
      const d = await addonFetch(CINEMETA_SEARCH,
        `/meta/${mtype}/${encodeURIComponent(id)}.json`, null, 6000);
      const fromMeta = normalizeCast(d.meta || {});
      if (fromMeta.length)
        list = normalizeCast({ cast: [...list, ...fromMeta] });
    }
  } catch { /* segue com o elenco que ja estava na ficha */ }
  if (!list.length) return;
  const missing = list.filter(c => !c.photo).slice(0, 12);
  if (missing.length) {
    const photos = await Promise.all(missing.map(c => castPhotoByName(c.name)));
    missing.forEach((c, i) => { if (photos[i]) c.photo = photos[i]; });
  }
  if (slot.isConnected) slot.innerHTML = castSectionHtml(list);
}
function bindAddonMetaButtons(rails, addons) {
  rails.querySelectorAll("[data-addon-meta]").forEach(b => b.onclick = async () => {
    pendingResumeStream = b.dataset.resumeStream || null;
    const [manifestUrl, mtype, id] = b.dataset.addonMeta.split("|");
    const a = addons.find(x => x.manifestUrl === manifestUrl); if (!a) return;
    openModal(`<div class="panel"><h3>Carregando detalhes…</h3></div>`);
    try {
      const metaPath = `/meta/${mtype}/${encodeURIComponent(id)}.json`;
      let data = null;
      try {
        // Ficha abre pelo mais rapido: addon do card e Cinemeta (id
        // IMDb) em paralelo, primeiro com meta ganha — antes esperava
        // o addon do card ate 8s p/ so entao tentar outra fonte. A
        // transmissao continua no addon autorizado, como antes.
        const metaFontes = [a];
        if (/^tt\d+/.test(id) && a.manifestUrl !== CINEMETA_SEARCH.manifestUrl)
          metaFontes.push(CINEMETA_SEARCH);
        data = await Promise.any(metaFontes.map(x =>
          addonFetch(x, metaPath, null, 5000)
            .then(d => { if (!d.meta) throw new Error("sem meta"); return d; })));
      } catch (e1) {
        // O addon do card pode ser só de catálogo e não servir /meta
        // (responde HTML). Detalhes então vêm de outra fonte pelo mesmo
        // id — Cinemeta p/ id IMDb (tt…) e os demais addons ativados,
        // em paralelo, primeiro que responder com meta ganha. A
        // transmissão continua no addon original/autorizado, como antes.
        const fontes = [];
        if (/^tt\d+/.test(id) && a.manifestUrl !== CINEMETA_SEARCH.manifestUrl)
          fontes.push(CINEMETA_SEARCH);
        (addons || []).filter(x => x.manifestUrl !== a.manifestUrl)
          .forEach(x => fontes.push(x));
        if (!fontes.length) throw e1;
        try {
          data = await Promise.any(fontes.map(x => addonFetch(x, metaPath)
            .then(d => { if (!d.meta) throw new Error("sem meta"); return d; })));
        } catch { throw e1; }
      }
      const m = data.meta || {};
      if (!m.name && !m.id) throw new Error("sem detalhes deste título");
      if (isAdultMeta(m, a.name) || isAdultText(b.title)) {
        document.querySelector("#modal")?.close();
        return toast("Conteúdo +18 só na área adulta, com PIN. 🔞");
      }
      if (kidsActive() && !titleKidsOk(m.genres)) {
        document.querySelector("#modal")?.close();
        return toast("Este título não entra no perfil infantil (até " + kidsAgeLabel(kidsMaxAge()) + ").");
      }
      // Titulos vinculados (dublado/legendado, outros addons): busca a
      // ficha deles tambem e funde os episodios num so, com altIds
      // p/ escolher a melhor fonte entre todos (dono 15:34).
      let altMetas = [];
      try {
        const alts = JSON.parse(decodeURIComponent(b.dataset.altMetas || "[]"));
        altMetas = (await Promise.all(alts.slice(0, 6).map(async (x) => {
          const xa = addons.find(y => y.manifestUrl === x.u)
            || { manifestUrl: x.u, name: "" };
          try {
            const d = await addonFetch(xa,
              `/meta/${x.t || mtype}/${encodeURIComponent(x.id)}.json`, null, 5000);
            return d.meta || null;
          } catch { return null; }
        }))).filter(x => x && !isAdultMeta(x));
      } catch { altMetas = []; }
      const videos = linkEpisodes([...(m.videos || []),
        ...altMetas.flatMap(x => x.videos || [])]);
      const seasons = [...new Set(videos.map(v => v.season).filter(Boolean))].sort((x, y) => x - y);
      const reason = a.searchOnly ? "" : addonBlockReason(a);
      const trailer = (m.trailers || []).find(t => t && (t.source || t.url));
      const trailerUrl = trailer
        ? (trailer.url || "https://www.youtube.com/watch?v=" + encodeURIComponent(trailer.source)) : "";
      const pills = (label, list) => (list || []).filter(Boolean).length
        ? `<div class="cine-row"><span class="cine-label">${label}</span>${
            list.filter(Boolean).slice(0, 8).map(x =>
              `<span class="cine-pill">${esc(x)}</span>`).join("")}</div>` : "";
      const epDate = (v) => {
        const d = v.released ? new Date(v.released) : null;
        return d && !isNaN(d) ? d.toLocaleDateString("pt-BR",
          { day: "numeric", month: "short", year: "numeric" }) : ""; };
      const epUpcoming = (v) => !epPlayable(v);
      openModal(`<div class="cine-detail cine-modal ${videos.length ? "has-episodes" : ""}">
        ${(m.background || m.poster) ? `<img class="cine-bg" src="${esc(m.background || m.poster)}" alt="" onerror="this.remove()">` : ""}
        <span class="cine-shade"></span>
        <div class="cine-content">
          ${m.poster ? `<img class="cine-poster" src="${esc(m.poster)}" alt="Capa de ${esc(m.name || "")}" onerror="this.remove()">` : ""}
          <div class="cine-info">
            ${m.logo ? `<img class="cine-logo" src="${esc(m.logo)}" alt="${esc(m.name || "")}" onerror="this.remove()">`
              : `<h2 class="cine-title">${esc(m.name || "Sem título")}</h2>`}
            <p class="cine-facts">
              ${m.imdbRating ? `<span class="cine-badge star">★ ${esc(m.imdbRating)}</span>` : ""}
              ${m.releaseInfo || m.year ? `<span class="cine-badge">${esc(m.releaseInfo || m.year)}</span>` : ""}
              ${m.runtime ? `<span class="cine-badge">${esc(m.runtime)}</span>` : ""}
              ${certOf(m) ? `<span class="cine-badge cert">${esc(certOf(m))}</span>` : ""}
            </p>
            ${(m.genres || []).length ? `<p class="cine-genres">${esc(m.genres.map(genrePt).join(" · "))}</p>` : ""}
            <div class="cine-actions">
              ${!reason && !videos.length
                ? `<button class="cine-btn primary" data-addon-stream="${esc(m.id || id)}">▶ Assistir</button>` : ""}
              ${!reason && !videos.length && offlineCapable() && addonDownloadAllowed(a)
                ? `<button type="button" class="cine-btn ghost" data-offline-download="${esc(m.id || id)}">⬇ Baixar</button>` : ""}
              ${trailerUrl ? `<a class="cine-btn" href="${esc(trailerUrl)}" target="_blank" rel="noopener">🎬 Trailer</a>` : ""}
              <button type="button" class="cine-btn ghost ${titleMark("favs", mtype + ":" + (m.id || id)) ? "on" : ""}" data-title-fav>${titleMark("favs", mtype + ":" + (m.id || id)) ? "★ Favorito" : "☆ Favoritar"}</button>
              <button type="button" class="cine-btn ghost ${titleMark("watched", mtype + ":" + (m.id || id)) ? "on" : ""}" data-title-watched>${titleMark("watched", mtype + ":" + (m.id || id)) ? "✓ Já vi" : "○ Já vi"}</button>
              <span class="cine-source">${esc(a.name)}</span>
            </div>
            <p class="cine-overview" data-synopsis>${esc(m.description || "Sinopse não informada pelo addon.")}</p>
            ${creditLine("Direção", m.director)}
            ${creditLine("Roteiro", m.writer)}
            ${creditLine("Produção", m.production || m.company || m.country)}
            ${reason ? `<p class="muted">🔒 ${esc(reason)}</p>
              ${!activeSub() && !isAdmin() ? '<a class="btn" href="#/planos">Ver planos</a>' : ""}` : ""}
          </div>
          ${videos.length ? `<aside class="cine-episodes">
            <input type="search" class="cine-ep-search" data-ep-search
              placeholder="Buscar episódio..." aria-label="Buscar episódio">
            ${(() => {
              // Temporadas de vidro: clica abre só os episódios dela,
              // clica de novo fecha; abrir outra fecha a anterior.
              const epDl = v => (!reason && !epUpcoming(v) && offlineCapable() && addonDownloadAllowed(a))
                ? `<button type="button" class="episode-dl" data-offline-download="${esc(v.id)}"
                    aria-label="Baixar episódio para assistir offline" title="Baixar offline">⬇</button>` : "";
              const epBtn = v => `<span class="episode-line"><button class="episode-row" data-addon-stream="${esc(v.id)}" data-alt-ids="${esc(encodeURIComponent(JSON.stringify(v.altIds || [v.id])))}"
                  data-ep-name="${esc(normTitle((v.title || v.name || "") + " " + (v.episode || "")))}"
                  ${reason || epUpcoming(v) ? "disabled" : ""}>
                ${v.thumbnail ? `<img src="${esc(v.thumbnail)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
                  : `<span class="episode-thumb-fallback">▶</span>`}
                <span class="episode-text"><b>${v.episode ? v.episode + ". " : ""}${esc(v.title || v.name || "Episódio")}</b>
                <small>${esc(epDate(v))}${epUpcoming(v) ? ' <span class="upcoming-badge">EM BREVE</span>' : ""}</small></span>
              </button>${epDl(v)}</span>`;
              const groups = seasons.map(sn => ({ label: `Temporada ${sn}`,
                eps: videos.filter(v => v.season === sn)
                  .sort((x, y) => (x.episode || 0) - (y.episode || 0)) }));
              const extras = videos.filter(v => !v.season);
              if (extras.length && seasons.length) groups.push({ label: "Extras", eps: extras });
              if (!groups.length) return `<div class="episode-rows">${videos.map(epBtn).join("")}</div>`;
              return groups.map((g, gi) => `
                <button type="button" class="season-glass" data-season-toggle="${gi}" aria-expanded="false">
                  <span>${esc(g.label)}</span><small>${g.eps.length} ep.</small>
                  <span class="season-chevron" aria-hidden="true">▾</span></button>
                <div class="season-panel" data-season-panel="${gi}" hidden>
                  <div class="episode-rows">${g.eps.map(epBtn).join("")}</div></div>`).join("");
            })()}
          </aside>` : ""}
        </div>
        <div id="cine-cast-slot">${castSectionHtml(normalizeCast({ cast: [...normalizeCast(m), ...altMetas.flatMap(x => normalizeCast(x))] }))}</div>
        <div id="addon-player" class="cine-player" hidden>
          <button type="button" class="cine-player-back" data-cine-back
            aria-label="Voltar para as informações">‹ Voltar</button>
          <div id="addon-player-body" class="cine-player-body"></div>
        </div>
      </div>`);
      const castList = normalizeCast({ cast: [...normalizeCast(m),
        ...altMetas.flatMap(x => normalizeCast(x))] });
      if (castList.some(c => !c.photo))
        fillCastPhotos(document.querySelector("#cine-cast-slot"), mtype,
          m.id || id, castList);
      fillSynopsisPt(document.querySelector("[data-synopsis]"), m.description);
      document.querySelector("[data-title-fav]")?.addEventListener("click", (e) =>
        toggleTitleMark("favs", mtype + ":" + (m.id || id), e.currentTarget));
      document.querySelector("[data-title-watched]")?.addEventListener("click", (e) =>
        toggleTitleMark("watched", mtype + ":" + (m.id || id), e.currentTarget));
      const epSearch = document.querySelector("[data-ep-search]");
      if (epSearch) epSearch.oninput = () => {
        const q = normTitle(epSearch.value);
        document.querySelectorAll(".episode-row").forEach(row => {
          row.style.display = !q || row.dataset.epName.includes(q) ? "" : "none"; });
        if (q) document.querySelectorAll("[data-season-panel]").forEach(x => x.hidden = false);
      };
      document.querySelectorAll("[data-season-toggle]").forEach(btn => btn.onclick = () => {
        const panel = document.querySelector(`[data-season-panel="${btn.dataset.seasonToggle}"]`);
        const opening = panel.hidden;
        document.querySelectorAll("[data-season-panel]").forEach(x => x.hidden = true);
        document.querySelectorAll("[data-season-toggle]").forEach(x => {
          x.setAttribute("aria-expanded", "false"); x.classList.remove("open"); });
        if (opening) { panel.hidden = false;
          btn.setAttribute("aria-expanded", "true"); btn.classList.add("open"); }
      });
      // Player por cima da tela de informações (pedido dele 30/12 21:20):
      // abre cobrindo a ficha, no mesmo tamanho, sem rolar a página e sem
      // tela cheia automática. "‹ Voltar" fecha o player e mostra a ficha.
      const cinePlayer = $("#addon-player");
      const closeCinePlayer = () => {
        cinePlayer.querySelectorAll("video").forEach(v => {
          try { v.pause(); v.removeAttribute("src"); v.load(); } catch {} });
        $("#addon-player-body").innerHTML = "";
        cinePlayer.hidden = true; };
      cinePlayer.querySelector("[data-cine-back]").onclick = closeCinePlayer;
      // Pre-busca das fontes ao abrir a ficha: clicar em Assistir nao
      // espera a ida e volta ao addon (cache 5min com dedupe). So addon
      // autorizado/liberado, igual ao clique; episodio pre-busca no hover.
      const streamCache = new Map();
      const fetchStreams = (streamId) => {
        const key = String(streamId);
        if (!streamCache.has(key)) {
          // Todos os addons liberados ao mesmo tempo, prazo de 15s
          // cada (addon PT e o lento: Iracemaflix levou ~11s) e play
          // liberado pelo primeiro com fonte EM PORTUGUES tocavel
          // (firstUsableStreams): addon lento nao segura mais a tela,
          // a fonte dele entra depois como reserva (streams.more).
          // SEMPRE todos os addons autorizados (dono do card primeiro):
          // addon so de catalogo (ex. Netflix/SCPlus, sem recurso
          // stream) devolvia vazio e o titulo caia em "ainda nao esta
          // nos addons autorizados" mesmo com fonte nos outros
          // (bug 31/12 13:54, desktop 1.0.9). Trava igual: so addon
          // ativado, autorizado, plano e assinatura liberados.
          const liberados = addons.filter(x =>
            !x.searchOnly && !addonBlockReason(x)
            && !isAdultAddonConfig(x));
          const donos = [...new Map(
            [a, ...liberados].filter(x => liberados.includes(x))
              .map(x => [x.manifestUrl, x])).values()];
          // Episodio vinculado: busca fonte de TODOS os ids (dublado,
          // legendado, numeracao absoluta) em todos os addons; a
          // melhor ganha no streamCandidates (dublado 1080p leve).
          const ep = videos.find(v => String(v.id) === String(streamId)
            || (v.altIds || []).map(String).includes(String(streamId)));
          const ids = [...new Set([String(streamId),
            ...(ep?.altIds || []).map(String)])].slice(0, 6);
          const epOpt = ep?.season ? { season: ep.season, episode: ep.episode,
            absolute: absoluteEpisodes(ids, ep) } : null;
          const jobs = donos.flatMap(x => ids.map(sid =>
            addonFetch(x, `/stream/${mtype}/${encodeURIComponent(sid)}.json`,
              null, 15000)
              .then(sd => (sd.streams || [])
                .filter(st => !isAdultText(
                  (st.name || "") + " " + (st.title || "")))
                .map(st => ({ ...st, _addon: x.name, _sid: sid })))
              .catch(() => [])));
          const todas = Promise.all(jobs).then(listas => listas.flat());
          const promise = firstUsableStreams(jobs, 600,
            { anime: isAnimeMeta(m, a.name), episode: epOpt }).then((streams) => {
            streams.more = todas;
            // Fonte que so toca pelo servidor (HTTP/Referer): proxy ja
            // aquecido na pre-busca, clique nao espera a assinatura.
            streamCandidates(streams, { anime: isAnimeMeta(m, a.name), episode: epOpt })
              .filter(s => detectStreamFormat(s.url, s.type) !== "embed"
                && (/^http:\/\//i.test(s.url)
                  || s.behaviorHints?.proxyHeaders?.request))
              .slice(0, 2).forEach(s => addonProxyUrl(s));
            return streams;
          });
          streamCache.set(key, promise);
          // Quando o addon lento responde, cache passa a ter todas as
          // fontes p/ proximo clique/tentar de novo.
          todas.then((full) => {
            if (streamCache.get(key) !== promise) return;
            if (full.length)
              streamCache.set(key, Promise.resolve(
                Object.assign(full, { more: todas })));
            else streamCache.delete(key); // vazio nao fica em cache: clicar de novo busca de novo
          }).catch(() => {});
          promise.catch(() => streamCache.delete(key));
          setTimeout(() => streamCache.delete(key), 5 * 60 * 1000);
        }
        return streamCache.get(key);
      };
      if (!reason) {
        const mainBtn = document.querySelector("[data-addon-stream]");
        if (mainBtn && !videos.length) fetchStreams(mainBtn.dataset.addonStream).catch(() => {});
        // Serie: primeiro episodio disponivel pre-buscado ao abrir a
        // ficha (antes so no hover; no celular/TV nao tem hover).
        const firstEp = [...document.querySelectorAll("[data-addon-stream]:not([disabled])")][0];
        if (videos.length && firstEp)
          fetchStreams(firstEp.dataset.addonStream).catch(() => {});
        document.querySelectorAll("[data-addon-stream]").forEach(btn => {
          const warm = () => fetchStreams(btn.dataset.addonStream).catch(() => {});
          btn.addEventListener("pointerover", warm, { passive: true });
          btn.addEventListener("focus", warm);
        });
      }
      if (pendingResumeStream) {
        const targetBtn = [...document.querySelectorAll("[data-addon-stream]")]
          .find(x => !x.disabled && (x.dataset.addonStream === pendingResumeStream
            || (JSON.parse(decodeURIComponent(x.dataset.altIds || "[]"))
                .map(String).includes(String(pendingResumeStream)))));
        pendingResumeStream = null;
        if (targetBtn) setTimeout(() => targetBtn.click(), 50);
      }
      document.querySelectorAll("[data-offline-download]").forEach(btn =>
        btn.onclick = (ev) => { ev.stopPropagation();
          const v = videos.find(x => String(x.id) === String(btn.dataset.offlineDownload));
          startOfflineDownload(btn, { fetchStreams,
            streamId: btn.dataset.offlineDownload,
            meta: { ...m, type: mtype }, mtype,
            episodeLabel: v ? { season: v.season, episode: v.episode,
              absolute: absoluteEpisodes(v.altIds || [v.id], v),
              label: epLabel(v) } : null }); });
      document.querySelectorAll("[data-addon-stream]").forEach(btn => btn.onclick = async () => {
        const box = $("#addon-player-body");
        cinePlayer.hidden = false;
        box.innerHTML = cleanLoadingHTML();
        try {
          // Fontes pre-buscadas ao abrir a ficha (fetchStreams): o
          // clique vai direto pro player, sem esperar o addon.
          const streams = await fetchStreams(btn.dataset.addonStream);
          // Contexto p/ proximo/anterior episodio no player nativo:
          // episodios ordenados (temporada -> episodio, extras no fim);
          // filme sem videos = sem botoes de episodio, so voltar.
          nativeEpisodeContext = videos.length ? {
            meta: { ...m, type: mtype }, videos: orderedEpisodes(videos),
            currentId: btn.dataset.addonStream, fetchStreams,
            manifestUrl: a.manifestUrl } : null;
          const episode = episodePayloadInfo(nativeEpisodeContext,
            btn.dataset.addonStream);
          if (streams.length) playStreamCandidates(box, streams,
            { meta: { ...m, type: mtype }, moreStreams: streams.more || null,
              episode,
              watch: { key: `${mtype}:${m.id || id}:${btn.dataset.addonStream}`,
                title: m.name || "", label: episode?.label || "",
                poster: m.poster || "", type: mtype, metaId: m.id || id,
                streamId: btn.dataset.addonStream,
                altIds: JSON.parse(decodeURIComponent(btn.dataset.altIds || "[]")),
                manifestUrl: a.manifestUrl } });
          else box.innerHTML = `<p class="muted cine-player-msg">Este título ainda não está nos addons autorizados da MAXFLIX TV.</p>`;
        } catch (e) { box.innerHTML = `<p class="muted cine-player-msg">Falha: ${esc(e.message)}</p>`; }
      });
    } catch (e) { openModal(`<div class="panel"><h3>Detalhes indisponíveis</h3>
      <p class="muted">Não consegui carregar os detalhes de “${esc(b.title || "este título")}”
      agora — o addon respondeu sem os dados deste título. Tente outro título ou volte daqui a pouco.</p></div>`); }
  });
}

/* ---------- download offline (dono 01/01 01:42; regra 02:02) ----------
   Botao Baixar SO aparece no aplicativo e SO em fonte de addon com
   as TRES marcas do admin: "downloadAllowed" (licenca permite
   baixar) + "downloadNoAds" (fonte sem anuncio) + "downloadNoWatermark"
   (fonte sem marca d'agua). Faltou uma = sem botao, sem download,
   mesmo tocando normal. Na escolha da fonte, streamCandidates ja
   descarta marca d'agua/propaganda e aqui conferimos de novo.
   O arquivo fica guardado no aparelho (pasta privada do app) e toca
   sem internet na guia Baixados; apagar libera o espaco na hora. */
const offlineCapable = () => !!nativePlayer()?.downloadOffline;
const addonDownloadAllowed = (a) => !!a?.downloadAllowed
  && !!a?.downloadNoAds && !!a?.downloadNoWatermark
  && !addonBlockReason(a);
function offlineList() {
  try { return JSON.parse(nativePlayer()?.listDownloads?.() || "[]"); }
  catch { return []; }
}
const fmtBytes = (n) => {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(".", ",") + " GB";
  if (n >= 1e6) return Math.round(n / 1e6) + " MB";
  if (n >= 1e3) return Math.round(n / 1e3) + " KB";
  return n + " B";
};
async function startOfflineDownload(btn, { fetchStreams, streamId, meta, mtype, episodeLabel }) {
  const bridge = nativePlayer();
  if (!bridge?.downloadOffline) return toast("Baixar para assistir offline é no aplicativo.");
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = "⬇ Preparando…";
  try {
    const streams = await fetchStreams(streamId);
    const ep = episodeLabel?.season ? episodeLabel : null;
    const cand = streamCandidates(streams || [],
      { anime: isAnimeMeta(meta), episode: ep })
      .filter(c => detectStreamFormat(c.url, c.type) !== "embed"
        && !streamWatermarked(c) && !streamSlate(c)
        && /\.(mp4|webm|mkv|m3u8)($|\?)/i.test(c.url));
    if (!cand.length) {
      toast("Esta fonte não permite baixar offline: só fonte com licença, sem anúncio e sem marca d'água.");
      return;
    }
    const c = cand[0];
    const r = bridge.downloadOffline(JSON.stringify({
      id: `${mtype}:${meta.id || meta.name}:${streamId}`,
      title: meta.name || "Sem título",
      label: episodeLabel?.label || "",
      poster: meta.poster || "", type: mtype, url: c.url,
      referer: c.behaviorHints?.proxyHeaders?.request?.Referer || "",
      user_agent: c.behaviorHints?.proxyHeaders?.request?.["User-Agent"] || "",
    }));
    if (r === "done") toast("Já está baixado: veja na guia Baixados. ⬇");
    else if (r === "downloading")
      toast("Baixando… acompanhe na guia Baixados e assista sem internet. ⬇");
    else toast("Não consegui começar o download agora.");
  } catch { toast("Não consegui começar o download agora."); }
  finally { btn.disabled = false; btn.textContent = old; }
}
function pageBaixados() {
  return `<section class="page wrap section">
    <div class="section-head"><div class="eyebrow">Sem internet</div>
    <h2>⬇ Baixados</h2>
    <p>Filmes e episódios guardados neste aparelho. Toque em Assistir
    para ver sem internet; apagar libera o espaço na hora.</p></div>
    <div id="baixados-list"><p class="muted">Carregando…</p></div></section>`;
}
function mountBaixados() {
  const box = $("#baixados-list"); if (!box) return;
  if (!offlineCapable()) {
    box.innerHTML = `<p class="muted">Baixar para assistir offline é no
      aplicativo MaxFlix TV. No site, baixe o aplicativo na guia Download.</p>`;
    return;
  }
  const draw = () => {
    if (route() !== "baixados" || !document.body.contains(box)) return;
    const items = offlineList();
    if (!items.length) {
      box.innerHTML = `<p class="muted">Nada baixado ainda. Abra um filme
        ou episódio e toque em <b>⬇ Baixar</b> quando a fonte permitir.</p>`;
      return;
    }
    box.innerHTML = items.map(e => `<article class="baixado-card">
      ${e.poster ? `<img src="${esc(e.poster)}" alt="" loading="lazy" onerror="this.remove()">` : ""}
      <div class="baixado-info"><b>${esc(e.title || "Sem título")}</b>
      ${e.label ? `<small>${esc(e.label)}</small>` : ""}
      <small>${e.state === "done" ? "Pronto · " + fmtBytes(e.bytes)
        : e.state === "downloading" ? "Baixando… " + (e.progress || 0) + "%"
        : esc(e.error || "Não baixou. Toque em Baixar de novo na ficha.")}</small>
      ${e.state === "downloading"
        ? `<span class="watch-bar"><i style="width:${Math.min(100, e.progress || 0)}%"></i></span>` : ""}
      </div>
      <div class="baixado-actions">
      ${e.state === "done"
        ? `<button class="btn small" data-off-play="${esc(e.id)}">▶ Assistir</button>` : ""}
      ${e.state === "downloading"
        ? `<button class="outline small" data-off-cancel="${esc(e.id)}">Cancelar</button>` : ""}
      <button class="outline small danger" data-off-del="${esc(e.id)}">Apagar</button>
      </div></article>`).join("");
    box.querySelectorAll("[data-off-play]").forEach(b => b.onclick = () => {
      if (!nativePlayer()?.playOffline?.(b.dataset.offPlay))
        toast("Arquivo não encontrado. Baixe de novo na ficha."); });
    box.querySelectorAll("[data-off-cancel]").forEach(b => b.onclick = () => {
      nativePlayer()?.cancelDownload?.(b.dataset.offCancel); draw(); });
    box.querySelectorAll("[data-off-del]").forEach(b => b.onclick = () => {
      nativePlayer()?.deleteDownload?.(b.dataset.offDel);
      toast("Download apagado."); draw(); });
    if (items.some(e => e.state === "downloading"))
      setTimeout(draw, 2000);
  };
  draw();
}
async function mountAddonAdmin() {
  const box = $("#addon-list"); if (!box) return;
  const list = await loadAddons();
  box.innerHTML = list.length ? list.map((a, i) => `<article class="admin-channel" data-addon-row="${i}">
    <div class="admin-channel-main">
      <div class="admin-channel-head"><b>${esc(a.name || "Addon")}</b> ${a.version ? "v" + esc(a.version) : ""}
        <span class="status-tag ${a.enabled ? "st-imported" : "st-incompatible"}">${a.enabled ? "Ativado" : "Desativado"}</span>
        <span class="status-tag ${a.rightsConfirmed ? "st-imported" : "st-pending_authorization"}">${a.rightsConfirmed ? "Autorizado" : "Pendente autorização"}</span>
        <small class="muted">disponibilidade: ${esc(a.availability || "unknown")}${a.lastCheckedAt ? " · " + new Date(a.lastCheckedAt).toLocaleString("pt-BR") : ""}</small></div>
      <small class="muted">${esc(a.manifestUrl)}</small>
      ${addonBlockReason({ ...a, enabled: true }) && !a.rightsConfirmed
        ? `<p class="muted">Motivo do bloqueio: pendente de autorização — sem reprodução pública até regularizar.</p>` : ""}
      <label>Motivo do bloqueio (se desativar)<input data-addon-block value="${esc(a.blockReason || "")}" placeholder="Ex.: manutenção do fornecedor"></label>
      <fieldset class="plan-perms"><legend>Planos que acessam (nenhum marcado = todos os pagos)</legend>
        ${FALLBACK_PLANS.map(p => `<label class="check"><input type="checkbox" data-addon-plan="${p.id}" ${(a.plans || []).includes(p.id) ? "checked" : ""}> ${esc(p.name)}</label>`).join("")}
      </fieldset>
      <label class="check"><input type="checkbox" data-addon-rights ${a.rightsConfirmed ? "checked" : ""}> Autorização comercial confirmada</label>
      <fieldset class="plan-perms"><legend>Baixar offline no app (precisa das 3 marcas)</legend>
        <label class="check"><input type="checkbox" data-addon-download ${a.downloadAllowed ? "checked" : ""}> Licença permite baixar offline</label>
        <label class="check"><input type="checkbox" data-addon-download-noads ${a.downloadNoAds ? "checked" : ""}> Fonte sem anúncio</label>
        <label class="check"><input type="checkbox" data-addon-download-nowatermark ${a.downloadNoWatermark ? "checked" : ""}> Fonte sem marca d'água</label>
      </fieldset>
      <p class="channel-actions">
        <button class="btn small" data-addon-toggle>${a.enabled ? "Desativar addon" : "Ativar addon"}</button>
        <button class="outline small" data-addon-save>Salvar permissões</button>
        <button class="outline small" data-addon-revalidate>Revalidar manifest</button>
        <button class="outline small danger" data-addon-remove>Remover</button></p>
    </div></article>`).join("")
    : "<p class='muted'>Nenhum addon adicionado ainda.</p>";
  box.querySelectorAll("[data-addon-row]").forEach(row => {
    const i = Number(row.dataset.addonRow);
    const collect = () => { const list2 = [...addonsCache];
      list2[i] = { ...list2[i], blockReason: row.querySelector("[data-addon-block]").value.trim(),
        rightsConfirmed: row.querySelector("[data-addon-rights]").checked,
        downloadAllowed: row.querySelector("[data-addon-download]").checked,
        downloadNoAds: row.querySelector("[data-addon-download-noads]").checked,
        downloadNoWatermark: row.querySelector("[data-addon-download-nowatermark]").checked,
        plans: [...row.querySelectorAll("[data-addon-plan]:checked")].map(x => x.dataset.addonPlan) };
      return list2; };
    row.querySelector("[data-addon-toggle]").onclick = async () => {
      const list2 = collect(); list2[i].enabled = !list2[i].enabled;
      await saveAddons(list2); toast(list2[i].enabled ? "Addon ativado." : "Addon desativado."); mountAddonAdmin(); };
    row.querySelector("[data-addon-save]").onclick = async () => {
      await saveAddons(collect()); toast("Permissões do addon salvas."); mountAddonAdmin(); };
    row.querySelector("[data-addon-remove]").onclick = async () => {
      const list2 = [...addonsCache]; list2.splice(i, 1);
      await saveAddons(list2); toast("Addon removido."); mountAddonAdmin(); };
    row.querySelector("[data-addon-revalidate]").onclick = async () => {
      const list2 = collect();
      try { const m = await addonFetch(list2[i], "/manifest.json");
        list2[i] = { ...list2[i], name: m.name || list2[i].name, version: m.version || "",
          catalogs: (m.catalogs || []).length, availability: "online",
          lastCheckedAt: new Date().toISOString() };
        toast(`Addon online: ${list2[i].name} v${list2[i].version}, ${list2[i].catalogs} catálogos.`);
      } catch (e) { list2[i] = { ...list2[i], availability: "offline",
          lastCheckedAt: new Date().toISOString() };
        toast("Addon indisponível: " + e.message); }
      await saveAddons(list2); mountAddonAdmin(); };
  });
}

/* ---------- painel administrativo (topo da Área do cliente) ---------- */
function savedAddons() {
  try { return JSON.parse(localStorage.getItem("maxflix_addons") || "[]"); } catch { return []; }
}
function adminPanelHTML() {
  const addons = savedAddons();
  return `<div class="panel admin-panel" id="admin-panel">
    <div class="eyebrow">Painel administrativo</div>
    <h3 style="margin:6px 0 4px">Colocar lista, addon e demonstração</h3>
    <p class="muted">Você é o administrador. Escolha o que quer fazer:</p>
    <div class="admin-actions">
      <button class="btn" data-admin-tab="m3u">📺 Colocar lista M3U</button>
      <button class="btn" data-admin-tab="canais">📡 Canais premium</button>
      <button class="btn" data-admin-tab="addon">🧩 Adicionar addon</button>
      <button class="btn" data-admin-tab="tmdb">🎬 Metadados TMDB</button>
      <button class="btn" data-admin-tab="financeiro">💰 Financeiro</button>
      <button class="btn" data-admin-tab="testes">⏱ Testes gratuitos</button>
      <button class="btn" data-admin-tab="adulto">🔞 Área +18</button>
      <button class="btn" data-admin-tab="embeds">🎬 Vídeos incorporados</button>
      <button class="btn" data-admin-tab="suporte">💬 Suporte (Muse)</button>
      <button class="outline" id="btn-clients-top">Clientes e revendedores</button>
    </div>

    <div class="admin-tab" id="admin-tab-m3u">
      <h4>Colocar listas M3U (várias ao mesmo tempo)</h4>
      <p class="muted">Cole <b>várias URLs</b> (uma por linha), envie <b>vários arquivos .m3u</b> e/ou cole o <b>conteúdo</b> — pode misturar tudo: os canais de <b>todas as listas somam</b> numa importação só, sem duplicar. Canal igual em mais de uma lista aparece uma vez só na grade, a fonte que funciona. Quem comprar já vê liberado, sem você mandar nada.</p>
      <form id="upload-form">
      <label>URLs das listas M3U (uma por linha)<textarea name="list_urls" rows="3" placeholder="https://.../lista1.m3u&#10;https://.../lista2.m3u"></textarea></label>
      <label>E/ou arquivos .m3u / .json (pode selecionar vários)<input type="file" name="file" accept=".m3u,.m3u8,.json" multiple></label>
      <label>E/ou cole o conteúdo de uma lista<textarea name="list_text" rows="4" placeholder="#EXTM3U&#10;#EXTINF:-1,Canal...&#10;https://..."></textarea></label>
      <label>Fornecedor licenciado<input name="provider" maxlength="120" placeholder="Ex.: nome do fornecedor autorizado"></label>
      <label>URL do EPG XMLTV (opcional, padrão Brasil)<input name="epg_url" type="url" value="https://raw.githubusercontent.com/limaalef/BrazilTVEPG/main/claro.xml"></label>
      <label>Acesso padrão dos canais<select name="access_level">
        <option value="subscriber">Assinante (cadeado para visitante)</option>
        <option value="free">Grátis para todos</option>
        <option value="admin">Só admin (testar antes)</option></select></label>
      <label>Demonstração padrão (segundos)<input name="demo_seconds" type="number" min="10" max="3600" value="60"></label>
      <div id="import-report-slot"></div>
      <label class="check"><input type="checkbox" name="replace"> Substituir lista atual</label>
      <button class="btn" style="margin-top:14px">Importar todas as listas</button>
      <span class="muted" id="upload-status"></span></form>
    </div>


    <div class="admin-tab" id="admin-tab-canais" hidden>
      <h4>Canais premium — gerenciamento completo</h4>
      <p class="muted">Nomes, logos, categorias automáticas, EPG, demonstração por canal, planos e permissão individual. Visitante vê a grade com cadeado; assinante assiste após pagamento confirmado.</p>
      <datalist id="channel-cats">${CATEGORIES.concat(["Filmes","Séries","Geral"]).map(c => `<option value="${esc(c)}">`).join("")}</datalist>
      <div id="admin-channels"><p class="muted">Abra esta aba para carregar os canais.</p></div>
    </div>
    <div class="admin-tab" id="admin-tab-addon" hidden>
      <h4>Adicionar addon</h4>
      <p class="muted">Cole a <b>URL do manifest</b> do addon. Ele fica registrado e monitorado; reprodução só entra com autorização comprovada.</p>
      <form id="addon-form">
      <label>URL do manifest<input name="manifest_url" type="url" required placeholder="https://.../manifest.json"></label>
      <label>Nome (opcional)<input name="addon_name" maxlength="80" placeholder="Ex.: FenixFlix"></label>
      <label class="check"><input type="checkbox" name="addon_rights"> Confirmo autorização para usar este addon comercialmente</label>
      <fieldset class="plan-perms"><legend>Baixar offline no app (precisa das 3 marcas)</legend>
      <label class="check"><input type="checkbox" name="addon_download"> Licença permite baixar offline</label>
      <label class="check"><input type="checkbox" name="addon_download_noads"> Fonte sem anúncio</label>
      <label class="check"><input type="checkbox" name="addon_download_nowatermark"> Fonte sem marca d'água</label>
      </fieldset>
      <button class="btn" style="margin-top:14px">Adicionar addon</button>
      <span class="muted" id="addon-status"></span></form>
      <div id="addon-list"><p class="muted">Carregando addons…</p></div>
    </div>

    <div class="admin-tab" id="admin-tab-financeiro" hidden>
      <h4>Painel financeiro</h4>
      <p class="muted">Indicadores reais do Mercado Pago: assinantes, receita bruta, taxas, líquido, vendas por plano e comissões. Cobrança real só após sandbox validado e aprovação.</p>
      <form id="fin-filter" class="fin-filter">
        <label>De<input type="date" name="since"></label>
        <label>Até<input type="date" name="until"></label>
        <label>Buscar cliente<input type="search" name="q" placeholder="nome ou e-mail"></label>
        <button class="btn">Atualizar</button>
      </form>
      <div id="fin-box"><p class="muted">Abra esta aba para carregar o financeiro.</p></div>
      <h4 style="margin-top:26px">Ajuste de acesso (com auditoria)</h4>
      <form id="fin-adjust">
        <label>E-mail do cliente<input name="email" type="email" required></label>
        <label>Dias (+ concede, − retira)<input name="days" type="number" required placeholder="Ex.: 30"></label>
        <label>Motivo<input name="reason" required maxlength="300" placeholder="Ex.: cortesia / correção"></label>
        <button class="btn" style="margin-top:12px">Aplicar ajuste</button>
        <span class="muted" id="fin-adjust-status"></span>
      </form>
    </div>


    <div class="admin-tab" id="admin-tab-testes" hidden>
      <h4>Testes gratuitos</h4>
      <p class="muted">Teste de 1 hora por conta. Contador começa na primeira reprodução; só canais autorizados.</p>
      <form id="trial-config-form">
        <label>Duração do teste<select name="minutes">
          <option value="30">30 minutos</option>
          <option value="60" selected>1 hora (padrão)</option>
          <option value="120">2 horas</option>
          <option value="360">6 horas</option></select></label>
        <label class="check"><input type="checkbox" name="enabled" checked> Teste grátis ativado</label>
        <button class="btn" style="margin-top:12px">Salvar configuração</button>
        <span class="muted" id="trial-config-status"></span>
      </form>
      <div id="trial-metrics"><p class="muted">Abra esta aba para carregar as métricas.</p></div>
    </div>

    <div class="admin-tab" id="admin-tab-adulto" hidden>
      <h4>Área +18 — addons adultos autorizados</h4>
      <p class="muted">Catálogo isolado dos demais: só assinante ativo maior de idade, com PIN, vê as capas. Reprodução só addon ativado <b>e</b> com autorização comercial confirmada.</p>
      <form id="adult-addon-form">
      <label>URL do manifest +18<input name="manifest_url" type="url" required placeholder="https://.../manifest.json"></label>
      <label>Nome (opcional)<input name="addon_name" maxlength="80"></label>
      <label>Nota de licença<input name="license_note" maxlength="500" placeholder="Ex.: licença comercial nº ..."></label>
      <label class="check"><input type="checkbox" name="rights"> Confirmo autorização comercial para distribuição</label>
      <label class="check"><input type="checkbox" name="enabled"> Ativar já</label>
      <button class="btn" style="margin-top:14px">Adicionar addon +18</button>
      <span class="muted" id="adult-addon-status"></span></form>
      <div id="adult-addon-list"><p class="muted">Abra esta aba para carregar.</p></div>
    </div>

    <div class="admin-tab" id="admin-tab-suporte" hidden>
      <h4>Suporte — o Muse responde na aba Suporte</h4>
      <p class="muted">Chamados abertos são os que o Muse não resolveu sozinho. Responda aqui.</p>
      <div id="support-admin-list"></div>
    </div>
    <div class="admin-tab" id="admin-tab-embeds" hidden>
      <h4>Vídeos incorporados (iframe/embed oficial)</h4>
      <p class="muted">Cadastre a <b>URL oficial de incorporação</b> do fornecedor (ex.: youtube-nocookie.com/embed/…). O player original carrega dentro da MAXFLIX; nada é baixado e nenhum link de transmissão é extraído. Use <b>exclusivamente</b> fornecedores que permitem incorporação e uso comercial.</p>
      <form id="embed-form">
      <label>Título<input name="title" maxlength="160" required placeholder="Nome do vídeo"></label>
      <label>URL de embed oficial (HTTPS)<input name="embed_url" type="url" required placeholder="https://www.youtube-nocookie.com/embed/..."></label>
      <label>Fornecedor<input name="provider" maxlength="80" placeholder="Ex.: YouTube / Vimeo / fornecedor licenciado"></label>
      <label>Capa (URL HTTPS, opcional)<input name="poster_url" type="url" placeholder="https://.../capa.jpg"></label>
      <label>Categoria<input name="category" maxlength="60" value="Vídeos"></label>
      <label>Descrição<textarea name="description" rows="2" maxlength="1000"></textarea></label>
      <label>Nota de licença<input name="license_note" maxlength="500" required placeholder="Ex.: incorporação comercial permitida, licença nº ..."></label>
      <fieldset class="plan-perms"><legend>Planos (nenhum = todos os pagos)</legend>
      ${FALLBACK_PLANS.map(p => `<label class="check"><input type="checkbox" name="embed-plan" value="${p.id}"> ${esc(p.name)}</label>`).join("")}</fieldset>
      <label class="check"><input type="checkbox" name="adult"> Conteúdo +18 (exige maioridade, assinatura ativa e PIN antes de carregar)</label>
      <label class="check"><input type="checkbox" name="rights" required> Confirmo que o fornecedor permite incorporação e uso comercial deste vídeo</label>
      <label class="check"><input type="checkbox" name="enabled" checked> Ativar já</label>
      <button class="btn" style="margin-top:14px">Adicionar vídeo incorporado</button>
      <span class="muted" id="embed-status"></span></form>
      <h4 style="margin-top:26px">Catálogo JSON</h4>
      <p class="muted">Importe em lote: <b>JSON</b> (array ou {"catalog":[...]} com title, embed_url, poster_url, category, provider, adult, plans, license_note) <b>ou lista de URLs oficiais de embed</b>, uma por linha, opcional "Título | URL | Categoria". Duplicados são pulados, indisponíveis entram desativados e o relatório mostra o motivo de cada um. Sem scraping e sem baixar vídeo.</p>
      <form id="embed-json-form">
      <label>Catálogo JSON ou lista de URLs de embed<textarea name="catalog_json" rows="6" placeholder='[{"title":"...","embed_url":"https://.../embed/...","category":"Vídeos","adult":true,"license_note":"..."}]&#10;ou uma URL por linha:&#10;Título do vídeo | https://fornecedor.example/embed/123 | Categoria'></textarea></label>
      <label>Categoria padrão da lista<input name="category" maxlength="60" placeholder="Ex.: Filmes +18"></label>
      <label class="check"><input type="checkbox" name="adult"> Lote +18 (todos exigem maioridade, assinatura ativa e PIN antes de carregar)</label>
      <label class="check"><input type="checkbox" name="fetch_metadata" checked> Buscar título/capa só pelo oEmbed oficial do fornecedor (YouTube/Vimeo), quando houver</label>
      <label>Nota de licença padrão (itens sem nota)<input name="license_note" maxlength="500"></label>
      <label class="check"><input type="checkbox" name="rights" required> Confirmo incorporação e uso comercial permitidos para todos os itens importados</label>
      <button class="btn" style="margin-top:12px">Importar lote</button>
      <button class="outline" type="button" id="embed-export">Exportar catálogo JSON</button>
      <span class="muted" id="embed-json-status"></span></form>
      <div id="embed-list"><p class="muted">Abra esta aba para carregar.</p></div>
    </div>

    <div class="admin-tab" id="admin-tab-tmdb" hidden>
      <h4>Metadados TMDB (Filmes e Séries)</h4>
      <p class="muted">A vitrine já funciona com o cache gerado. Para atualizar capas, notas e busca direto do TMDB em pt-BR, cole <b>sua chave de API TMDB</b>. Ela fica <b>só neste navegador</b>, nunca no código público do site.</p>
      <p class="muted">Uso comercial do TMDB exige licença comercial própria (sales@themoviedb.org). Sem licença, deixe a chave desligada e use só o cache.</p>
      <form id="tmdb-form">
      <label>Chave de API TMDB (ou token de leitura)<input name="tmdb_key" type="password" autocomplete="off" placeholder="${tmdbKey() ? "Chave salva neste navegador — cole outra para trocar" : "Cole sua chave TMDB"}"></label>
      <label class="check"><input type="checkbox" name="tmdb_license" ${tmdbLicensed() ? "checked" : ""}> Confirmo que tenho licença TMDB aplicável ao uso comercial</label>
      <button class="btn" style="margin-top:14px">Salvar e testar TMDB</button>
      <button class="outline" type="button" id="tmdb-clear">Remover chave</button>
      <span class="muted" id="tmdb-status">${tmdbKey() ? (tmdbLicensed() ? " TMDB ao vivo ligado neste navegador." : " Chave salva, mas desligada sem confirmação de licença.") : " Usando cache gerado."}</span></form>
      <p class="fine">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    </div>
  </div>`;
}

function clienteActionsHTML() {
  return `    <p class="settings-actions"><a class="btn" href="#/planos">${activeSub() ? "Renovar assinatura" : "Assinar agora"}</a>
    <a class="outline" href="#/download" data-app-download>Download</a>
    <a class="outline" href="#/favoritos">★ Favoritos</a>
    <button class="outline" id="btn-reseller">Revendedor</button>
    <a class="outline" href="#/adulto">Área +18</a>
    ${isAdmin() ? '<button class="outline" id="btn-clients">Clientes e revendedores</button>' : ""}
    <button class="outline" id="logout">Sair</button></p>
    ${nativePlayer() ? `<div class="panel settings-panel" style="margin-top:12px">
      <h3 style="margin-top:0">Atualização do aplicativo</h3>
      <p class="muted">Versão instalada: <b>${esc(nativePlayer().version?.() || "?")}</b>.
      Versão nova o aplicativo avisa e atualiza por aqui, mantendo seu login.</p>
      <button class="btn" id="btn-check-update">Verificar atualização</button>
    </div>` : ""}
`;
}
async function pageCliente() {
  const settings = route() === "configuracoes";
  if (!user) return `<section class="page wrap section settings-page"><div class="section-head settings-head">
    <div class="eyebrow">${settings ? "Configurações" : "Área do cliente"}</div><h2>${settings ? "Configurações" : "Minha conta"}</h2>
    <p>Entre ou crie sua conta para gerenciar sua assinatura e assistir.</p></div>
    <p><button class="btn" id="cli-login">Entrar</button>
    <button class="outline" id="cli-signup">Criar conta</button></p></section>`;
  const exp = subscription?.expires_at ? new Date(subscription.expires_at) : null;
  const days = exp ? Math.max(0, Math.ceil((exp - Date.now()) / 864e5)) : 0;
  const plan = planById(subscription?.plan_id);
  return `<section class="page wrap section settings-page">
    <div class="section-head settings-head"><div class="eyebrow">${settings ? "Configurações · Conta e pagamento" : "Área do cliente"}</div>
    <h2>${settings ? "Ajustes" : "Olá, " + esc(profile?.name || user.email)}</h2>
    ${settings ? `<p>Olá, ${esc(profile?.name || user.email)} · assinatura, pagamento e histórico.</p>` : ""}</div>
    <div class="dash dash-compact">
      <div class="stat"><small>Plano</small><b>${esc(plan?.name || "—")}</b></div>
      <div class="stat"><small>Status</small><b class="${activeSub()||isAdmin() ? "ok" : "bad"}">${isAdmin() ? "Admin · Vitalícia" : activeSub() ? "Ativa" : "Inativa/vencida"}</b></div>
      <div class="stat"><small>Dias restantes</small><b>${isAdmin() ? "∞" : activeSub() ? days : 0}</b></div>
      <div class="stat"><small>Ativação</small><b>${isAdmin() ? "Vitalícia" : dateBR(subscription?.starts_at)}</b></div>
      <div class="stat"><small>Vencimento</small><b>${isAdmin() ? "Nunca" : dateBR(subscription?.expires_at)}</b></div>
    </div>
    ${settings ? settingsMenuHTML() : clienteActionsHTML()}
    ${!isAdmin() && activeSub() && days <= 7 ? `<div class="pay-status wait"><b>Sua assinatura vence em ${days} ${days === 1 ? "dia" : "dias"}.</b> Renove quando quiser; o novo período soma ao que ainda resta.</div>` : ""}
    ${!isAdmin() && !activeSub() && subscription?.expires_at ? `<div class="pay-status bad"><b>Assinatura vencida.</b> Sua conta e histórico estão preservados; renove para liberar de novo.</div>` : ""}
    ${settings ? "" : '<div id="pay-history"></div>'}
    ${isAdmin() ? adminPanelHTML() : ""}
    ${activeSub() || isAdmin() ? `
      <h3 style="margin-top:18px">Assistir agora</h3>
      <div class="player-wrap"><video controlsList="nodownload" oncontextmenu="return false" id="player" controls playsinline></video>
      <div class="player-top"><span class="live-tag">MAXFLIX</span><span id="now-playing">Escolha um item da lista</span>
      <span class="quality">HD</span></div></div>
      <div class="searchbar" style="margin-top:18px"><input id="catalog-search" placeholder="Buscar filme, canal, grupo..."></div>
      <div id="catalog-grid" class="catalog-grid" aria-busy="true">${'<div class="skeleton"></div>'.repeat(6)}</div>`
    : `<div class="panel settings-panel" style="margin-top:14px"><h3>Assine para liberar o catálogo</h3>
       <p class="muted">Planos a partir de R$ 9,99/mês. Enquanto isso, experimente 1 hora grátis.</p>
       <a class="btn" href="#/planos">Ver planos</a> <a class="outline" href="#/canais">Teste grátis</a></div>`}
    <p class="fine" style="margin-top:14px">Suporte: <a href="https://wa.me/5584998427802?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20MaxFlix%20TV%20e%20preciso%20de%20ajuda." target="_blank" rel="noopener">fale com uma pessoa no WhatsApp</a> ou <a href="#/suporte">pergunte ao Muse na aba Suporte</a>.</p>
  </section>`;
}
async function mountCliente() {
  const li = $("#cli-login"); if (li) li.onclick = () => openAccount("login");
  const su = $("#cli-signup"); if (su) su.onclick = () => openAccount("signup");
  const lo = $("#logout"); if (lo) lo.onclick = async () => {
    await supa.auth.signOut(); user = profile = subscription = null; catalog = []; channelCatalog = null; syncTrialButtons(); render(); };
  mountSettingsMenu();
  mountPayHistory();
  const br = $("#btn-reseller"); if (br) br.onclick = openReseller;
  const bu = $("#btn-check-update");
  if (bu) bu.onclick = () => {
    const native = nativePlayer();
    if (native?.checkUpdate) { toast("Conferindo atualização…"); native.checkUpdate(); }
    else toast("Atualize o aplicativo uma última vez pela guia Download do site para receber as próximas atualizações por dentro do app.");
  };
  const bc = $("#btn-clients"); if (bc) bc.onclick = openAdminClients;
  document.querySelectorAll("[data-admin-tab]").forEach(b => b.onclick = () => {
    document.querySelectorAll(".admin-tab").forEach(t => t.hidden = t.id !== "admin-tab-" + b.dataset.adminTab);
    if (b.dataset.adminTab === "canais") mountAdminChannels();
    if (b.dataset.adminTab === "addon") mountAddonAdmin();
    if (b.dataset.adminTab === "financeiro") mountFinanceiro();
    if (b.dataset.adminTab === "testes") mountTrialAdmin();
    if (b.dataset.adminTab === "adulto") mountAdultAdmin();
    if (b.dataset.adminTab === "embeds") mountEmbedAdmin();
    if (b.dataset.adminTab === "suporte") mountSupportAdmin();
    $("#admin-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }); });
  const bct = $("#btn-clients-top"); if (bct) bct.onclick = openAdminClients;
  const up = $("#upload-form");
  if (up) up.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(up);
    const status = $("#upload-status");
    try {
      // Várias listas AO MESMO TEMPO: URLs (uma por linha) + vários
      // arquivos + conteúdo colado, tudo somando numa importação só.
      const urls = String(f.get("list_urls") || "").split(/\r?\n/)
        .map(u => u.trim()).filter(Boolean).slice(0, 20);
      const files = f.getAll("file").filter(x => x && x.size).slice(0, 20);
      const pasted = String(f.get("list_text") || "").trim();
      if (!urls.length && !files.length && !pasted)
        return toast("Cole as URLs, envie os arquivos ou cole o conteúdo das listas.");
      if (status) status.textContent =
        ` Baixando/lendo ${urls.length + files.length + (pasted ? 1 : 0)} lista(s)…`;
      const settled = await Promise.allSettled([
        ...urls.map(async (url) => {
          const resp = await fetch(url);
          if (!resp.ok) throw new Error(url + " respondeu " + resp.status);
          let filename = (url.split("/").pop() || "lista.m3u").split("?")[0] || "lista.m3u";
          if (!/\.(m3u8?|json)$/i.test(filename)) filename += ".m3u";
          return { filename, content: await resp.text() }; }),
        ...files.map(async (file) =>
          ({ filename: file.name, content: await file.text() })),
        ...(pasted ? [Promise.resolve({ filename: "lista-colada.m3u", content: pasted })] : []),
      ]);
      const lists = settled.filter(x => x.status === "fulfilled")
        .map(x => x.value).filter(l => l.content.trim());
      const failed = settled.filter(x => x.status === "rejected")
        .map(x => x.reason?.message || "falha ao baixar");
      if (!lists.length) throw new Error(failed.join(" · ") || "nenhuma lista legível");
      if (failed.length) toast("Não baixou: " + failed.join(" · ") +
        " — importando as demais.");
      const count = lists.reduce((n, l) =>
        n + (l.content.match(/#EXTINF/g) || []).length, 0);
      if (status) status.textContent = count
        ? ` Importando ${lists.length} lista(s), ${count} canais…` : " Importando…";
      // Importação SÓ pela Edge Function (service_role). O fallback antigo
      // gravava direto em materials como authenticated: esse papel não tem
      // SELECT na coluna url (proteção da grade), então o UPSERT batia em
      // "permission denied for table materials" — e, com "substituir"
      // marcado, o delete direto apagava o catálogo antes de falhar.
      // Várias listas: manda uma por vez por dentro (payload menor, sem
      // timeout) e soma os relatórios; para ele continua tudo de uma vez.
      // "Substituir" vale na 1ª lista (backend só apaga antigos depois de
      // gravar os novos); as demais somam.
      const agg = { found: 0, added: 0, updated: 0, ignored: 0, imported: 0,
        excluded: 0, duplicates: 0, incompatible: 0, unavailable: 0,
        pending_authorization: 0, lists: lists.length, items: [] };
      // Lista grande (ex.: 2.861 canais) numa chamada só estourava a Edge
      // Function e voltava "non-2xx" sem motivo. Agora vai em lotes de
      // 400 canais, sem duplicar o conteúdo no payload (antes ia em
      // lists[] E em content), somando o relatório; para ele continua
      // tudo de uma vez. Falha transitória (5xx/rede) tenta 1 vez mais.
      const chunkList = (list) => {
        if (/\.json$/i.test(list.filename)) {
          try { const d = JSON.parse(list.content);
            const arr = Array.isArray(d) ? d : null;
            if (arr && arr.length > 400) { const out = [];
              for (let i = 0; i < arr.length; i += 400)
                out.push({ filename: list.filename,
                  content: JSON.stringify(arr.slice(i, i + 400)) });
              return out; } } catch { /* JSON inválido: servidor classifica */ }
          return [list];
        }
        const lines = list.content.split(/\r?\n/);
        const header = lines.find(l => l.trim().startsWith("#EXTM3U")) || "#EXTM3U";
        const blocks = []; let cur = [];
        for (const line of lines) {
          if (line.trim().startsWith("#EXTINF") && cur.length) { blocks.push(cur); cur = []; }
          if (!line.trim().startsWith("#EXTM3U")) cur.push(line);
        }
        if (cur.some(l => l.trim())) blocks.push(cur);
        if (blocks.length <= 400) return [list];
        const out = [];
        for (let i = 0; i < blocks.length; i += 400)
          out.push({ filename: list.filename,
            content: header + "\n" + blocks.slice(i, i + 400).flat().join("\n") });
        return out;
      };
      const jobs = lists.flatMap((list, li) =>
        chunkList(list).map((chunk, ci) => ({ ...chunk, li, ci })));
      if (f.get("replace") === "on" && jobs.length > 1)
        toast("Lista grande em lotes: importando sem substituir (nada é apagado).");
      for (let ji = 0; ji < jobs.length; ji++) {
        const job = jobs[ji];
        if (status && jobs.length > 1)
          status.textContent = ` Importando ${job.filename} — lote ${ji + 1}/${jobs.length}…`;
        const payload = { lists: [{ filename: job.filename, content: job.content }],
          // Sem guia de direitos na importação: fornecedor com licença já
          // cadastrada publica sozinho no servidor; fornecedor novo entra
          // pendente e o admin ativa em Canais premium (tirar do invisível).
          rights_confirmed: false, license_note: "",
          // Substituir só em chamada única: em lotes, o 1º lote apagaria
          // canais que ainda vêm nos lotes seguintes.
          replace: f.get("replace") === "on" && jobs.length === 1,
          provider: f.get("provider"), epg_url: f.get("epg_url"),
          access_level: f.get("access_level"), demo_seconds: Number(f.get("demo_seconds")) || 60 };
        let part;
        try { part = await fn("subir-lista", payload); }
        catch (err) {
          if (!(err.httpStatus >= 500 || !err.httpStatus)) throw err;
          if (status) status.textContent = ` Falha transitória (${err.message}); tentando o lote ${ji + 1} de novo…`;
          await new Promise(r => setTimeout(r, 2000));
          part = await fn("subir-lista", payload);
        }
        for (const k of ["found", "added", "updated", "ignored", "imported",
          "excluded", "duplicates", "incompatible", "unavailable",
          "pending_authorization"]) agg[k] += Number(part[k]) || 0;
        if (Array.isArray(part.items)) agg.items.push(...part.items);
        if (part.replace_warning)
          toast("Importado, mas não removeu antigos: " + part.replace_warning);
      }
      const r = agg, fallbackReport = null;
      const report = r.found ? r : fallbackReport;
      if (report) {
        saveImportReport(report); // enxuto e sem throw: quota não derruba a importação
        const slot = $("#import-report-slot");
        if (slot) { slot.innerHTML = importReportHTML(report); mountImportReport(report); }
        toast(`Importação: ${report.added ?? report.imported} publicados, ${report.updated || 0} atualizados, ${report.pending_authorization || 0} pendentes de autorização (invisíveis ao cliente), ${report.ignored ?? report.excluded} ignorados.`);
        if (status) status.textContent = ` Relatório${report.lists ? ` (${report.lists} listas)` : ""}: ${report.found} encontrados · ${report.added ?? report.imported} publicados · ${report.updated || 0} atualizados · ${report.pending_authorization || 0} pendentes de autorização (cadastrados, invisíveis ao cliente) · ${report.ignored ?? report.excluded} ignorados.`;
      } else {
        toast(`Lista importada: ${r.inserted} itens.`);
        if (status) status.textContent = ` Pronto: ${r.inserted} itens importados.`;
      }
      catalog = []; mountClienteGrid(); }
    catch (err) { toast("Falha no envio: " + err.message + " Se foi pela URL, tente enviar o arquivo .m3u.");
      if (status) status.textContent = " Falhou: " + err.message; } };
  const af = $("#addon-form");
  if (af) af.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(af);
    const urls = splitManifestUrls(f.get("manifest_url"));
    const status = $("#addon-status");
    if (!urls.length) return toast("Cole a URL HTTPS do manifest.");
    const typedName = String(f.get("addon_name") || "").trim();
    const now = new Date().toISOString();
    const added = await Promise.all(urls.map(async (manifestUrl) => {
      let name = urls.length === 1 ? typedName : "", version = "", validated = false;
      try { const resp = await fetch(manifestUrl); const m = await resp.json();
        if (!resp.ok || !(m.name || m.id)) throw new Error("manifest inválido");
        name = name || m.name || m.id || "Addon"; version = m.version || ""; validated = true; }
      catch { name = name || "Addon"; }
      return { name, version, manifestUrl, rightsConfirmed: f.get("addon_rights") === "on",
        downloadAllowed: f.get("addon_download") === "on",
        downloadNoAds: f.get("addon_download_noads") === "on",
        downloadNoWatermark: f.get("addon_download_nowatermark") === "on",
        enabled: true, plans: [], blockReason: "", availability: validated ? "online" : "unknown",
        lastCheckedAt: now, addedAt: now, _validated: validated };
    }));
    const list = expandAddonEntries(await loadAddons())
      .filter(a => !urls.includes(a.manifestUrl))
      .concat(added.map(({ _validated, ...a }) => a));
    addonsCache = null;
    safeSetLocal("maxflix_addons", JSON.stringify(list));
    const { error } = await supa.from("settings")
      .upsert({ key: "addons_config", value: JSON.stringify(list) }, { onConflict: "key" });
    const ok = added.filter(a => a._validated), bad = added.filter(a => !a._validated);
    toast((ok.length ? `Addon${ok.length > 1 ? "s" : ""} adicionado${ok.length > 1 ? "s" : ""}: ` +
        ok.map(a => a.name + (a.version ? " v" + a.version : "")).join(", ") + "." : "") +
      (bad.length ? ` Registrado sem validar o manifest: ${bad.map(a => a.manifestUrl).join(" · ")}` : ""));
    if (status) status.textContent = error ? " Salvo neste navegador." : " Salvo para o site.";
    render(); };
  const emf = $("#embed-form");
  if (emf) emf.onsubmit = async (e) => { e.preventDefault();
    const f = new FormData(emf); const st = $("#embed-status");
    try { const r = await fn("embeds", { action: "admin_add", item: {
        title: f.get("title"), embed_url: f.get("embed_url"), provider: f.get("provider"),
        poster_url: f.get("poster_url"), category: f.get("category"),
        description: f.get("description"), license_note: f.get("license_note"),
        adult: f.get("adult") === "on", enabled: f.get("enabled") === "on",
        rights_confirmed: f.get("rights") === "on",
        plans: f.getAll("embed-plan") } });
      if (r.imported) { toast("Vídeo incorporado adicionado."); emf.reset(); mountEmbedAdmin(); }
      else if (st) st.textContent = " Não entrou: " + (r.skipped?.[0]?.reason || "inválido");
    } catch (err) { if (st) st.textContent = " Falhou: " + err.message; } };
  const ejf = $("#embed-json-form");
  if (ejf) ejf.onsubmit = async (e) => { e.preventDefault();
    const f = new FormData(ejf); const st = $("#embed-json-status");
    const rawText = String(f.get("catalog_json") || "").trim();
    let payload = { action: "admin_import", text: rawText };
    if (rawText.startsWith("[") || rawText.startsWith("{")) {
      let parsed; try { parsed = JSON.parse(rawText); }
      catch { if (st) st.textContent = " JSON inválido."; return; }
      const items = Array.isArray(parsed) ? parsed : parsed.catalog;
      if (!Array.isArray(items)) { if (st) st.textContent = " JSON precisa ser uma lista ou {catalog:[...]}."; return; }
      payload = { action: "admin_import", items };
    }
    try { const r = await fn("embeds", { ...payload,
        adult: f.get("adult") === "on", category: f.get("category") || "",
        fetch_metadata: f.get("fetch_metadata") === "on",
        rights_confirmed: f.get("rights") === "on", license_note: f.get("license_note") });
      if (st) st.textContent = ` Importados: ${r.imported} (atualizados: ${r.updated_existing || 0}, duplicados pulados: ${r.duplicates || 0}, indisponíveis desativados: ${(r.unavailable || []).length}). Pulados: ${(r.skipped || []).length}` +
        ((r.skipped || []).length ? " (" + r.skipped.map(x => (x.title || x.embed_url || "?") + ": " + x.reason).join("; ") + ")" : "") +
        ((r.unavailable || []).length ? " Indisponíveis: " + r.unavailable.map(x => x.title + ": " + x.reason).join("; ") : "");
      mountEmbedAdmin();
    } catch (err) { if (st) st.textContent = " Falhou: " + err.message; } };
  const eex = $("#embed-export");
  if (eex) eex.onclick = async () => {
    try { const r = await fn("embeds", { action: "admin_export" });
      const ta = document.querySelector('#embed-json-form textarea[name="catalog_json"]');
      if (ta) ta.value = JSON.stringify(r.catalog || [], null, 2);
      toast("Catálogo JSON exportado para a caixa acima.");
    } catch (err) { toast("Exportar falhou: " + err.message); } };
  const aaf = $("#adult-addon-form");
  if (aaf) aaf.onsubmit = async (e) => { e.preventDefault();
    const f = new FormData(aaf); const st = $("#adult-addon-status");
    const urls = splitManifestUrls(f.get("manifest_url"));
    if (!urls.length) { if (st) st.textContent = " Cole a URL HTTPS do manifest."; return; }
    try { const names = [];
      for (const manifest_url of urls) {
        const r = await fn("area-adulta", { action: "admin_add", manifest_url,
          name: urls.length === 1 ? f.get("addon_name") : "",
          license_note: f.get("license_note"), rights_confirmed: f.get("rights") === "on",
          enabled: f.get("enabled") === "on" });
        names.push(r.addon.name); }
      toast("Addon +18 " + names.join(", ") + " adicionado.");
      if (st) st.textContent = " Salvo."; mountAdultAdmin();
    } catch (err) { if (st) st.textContent = " Falhou: " + err.message; } };
  document.querySelectorAll("[data-addon-remove]").forEach(b => b.onclick = async () => {
    const list = savedAddons(); list.splice(Number(b.dataset.addonRemove), 1);
    safeSetLocal("maxflix_addons", JSON.stringify(list));
    await supa.from("settings").upsert({ key: "addons_config", value: JSON.stringify(list) }, { onConflict: "key" });
    render(); });
  const tf = $("#tmdb-form");
  if (tf) tf.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(tf);
    const key = String(f.get("tmdb_key") || "").trim() || tmdbKey();
    const status = $("#tmdb-status");
    if (!key) return toast("Cole sua chave de API TMDB.");
    safeSetLocal("maxflix_tmdb_key", key);
    safeSetLocal("maxflix_tmdb_license", f.get("tmdb_license") === "on" ? "1" : "0");
    tmdbLive = { movie: null, tv: null };
    if (f.get("tmdb_license") !== "on") {
      if (status) status.textContent = " Chave salva e desligada: confirme a licença para ligar.";
      return toast("Chave salva. Confirme a licença TMDB para ligar a busca ao vivo."); }
    if (status) status.textContent = " Testando TMDB…";
    try { const d = await tmdbFetch("/movie/popular", { page: 1 });
      if (status) status.textContent = ` TMDB ligado: ${(d.results || []).length} filmes populares em pt-BR.`;
      toast("TMDB ligado. Abra Filmes ou Séries para ver a vitrine atualizada."); }
    catch (err) { if (status) status.textContent = " Falhou: " + err.message;
      toast("TMDB não respondeu: " + err.message); } };
  const tc = $("#tmdb-clear");
  if (tc) tc.onclick = () => { localStorage.removeItem("maxflix_tmdb_key");
    localStorage.removeItem("maxflix_tmdb_license"); tmdbLive = { movie: null, tv: null };
    toast("Chave TMDB removida. Vitrine voltou ao cache."); render(); };
  if (activeSub() || isAdmin()) mountClienteGrid();
}
async function mountClienteGrid() {
  mountSeekBar($("#player"));
  const grid = $("#catalog-grid"); if (!grid) return;
  try { await ensureCatalog(); }
  catch { grid.textContent = "Lista indisponível para sua assinatura."; return; }
  const draw = (q) => {
    const items = catalog.filter(i =>
      (i.name + " " + i.group_name).toLowerCase().includes(q)).slice(0, 160);
    grid.innerHTML = items.map(i => `<button class="catalog-item" data-id="${esc(i.id)}" data-name="${esc(i.name)}">
      ${i.logo_url ? `<img src="${esc(i.logo_url)}" alt="" loading="lazy" decoding="async">` : ""}
      <span>${esc(i.name)}</span><small>${esc(i.group_name)}</small></button>`).join("")
      || "<p class='muted'>Nada encontrado.</p>";
    grid.querySelectorAll("[data-id]").forEach(b => b.onclick = async () => {
      $("#now-playing").textContent = b.dataset.name;
      const video = $("#player");
      try {
        const item = catalog.find((c) => String(c.id) === String(b.dataset.id))
          || { id: b.dataset.id };
        await playSources(video, item, {
          onSwitch: (failedId) => playSources(video, item,
            { startAfterId: failedId }).catch(() =>
            toast("Transmissão indisponível agora. Tente outro canal.")) });
      } catch { toast("Não foi possível liberar este item."); }
    });
  };
  draw("");
  const s = $("#catalog-search"); if (s) s.oninput = (e) => draw(e.target.value.toLowerCase());
}

/* ---------- conta / modal (preservado) ---------- */
function openModal(html) {
  // PIN/modal sempre por cima do video: no app a previa e nativa e
  // cobre a WebView, entao ela para antes do dialog abrir e volta
  // quando ele fecha (site/APK/desktop carregam este mesmo app.js).
  try { tvGuide?.suspendPreviewForModal?.(); } catch {}
  try { nativePlayer()?.stopPreview?.(); } catch {}
  $("#modal-body").innerHTML = html; const m = $("#modal");
  if (!m.dataset.previewResumeHook) {
    m.dataset.previewResumeHook = "1";
    m.addEventListener("close", () => {
      try { tvGuide?.resumePreviewAfterModal?.(); } catch {} });
  }
  if (!m.open) m.showModal(); }
function openAccount(mode = "login") {
  if (user) { $("#modal").close(); location.hash = "#/cliente"; return; }
  openModal(`<h2>${mode === "login" ? "Entrar" : "Criar conta"}</h2>
    <form id="auth-form">
    ${mode === "signup" ? '<label class="formfield">Nome<input placeholder="Seu nome" name="name" required maxlength="80"></label>' : ""}
    <label class="formfield">E-mail<input placeholder="voce@email.com" name="email" type="email" required></label>
    <label class="formfield">Senha<input placeholder="Mínimo 10 caracteres" name="password" type="password" required minlength="10"></label>
    ${mode === "signup" ? '<label class="check"><input type="checkbox" required> Aceito a política de privacidade</label>' : ""}
    <button class="btn auth-submit">${mode === "login" ? "Entrar" : "Cadastrar"}</button></form>
    <button class="text-btn" id="auth-toggle">${mode === "login" ? "Criar conta" : "Já tenho conta"}</button>
    ${mode === "login" ? '<button class="text-btn" id="auth-reset">Esqueci a senha</button>' : ""}`);
  $("#auth-toggle").onclick = () => openAccount(mode === "login" ? "signup" : "login");
  const reset = $("#auth-reset");
  if (reset) reset.onclick = async () => {
    const email = prompt("Seu e-mail:"); if (!email) return;
    await supa.auth.resetPasswordForEmail(email, { redirectTo: location.href });
    toast("Se o e-mail existir, enviamos o link de recuperação."); };
  $("#auth-form").onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    const email = String(f.get("email") || "").trim().toLowerCase(), password = f.get("password");
    const submitBtn = e.target.querySelector(".auth-submit");
    if (submitBtn) { submitBtn.disabled = true; submitBtn.setAttribute("aria-busy", "true");
      submitBtn.textContent = mode === "login" ? "Entrando…" : "Criando sua conta…"; }
    const res = mode === "login"
      ? await supa.auth.signInWithPassword({ email, password })
      : await supa.auth.signUp({ email, password, options: { data: { name: f.get("name") } } });
    if (res.error) { if (submitBtn) { submitBtn.disabled = false;
        submitBtn.removeAttribute("aria-busy");
        submitBtn.textContent = mode === "login" ? "Entrar" : "Cadastrar"; }
      return toast(res.error.message); }
    await loadMe(); $("#modal").close();
    toast(mode === "login" ? "Bem-vindo!" : "Conta criada. Confirme o e-mail se pedido.");
    if (route() === "checkout") render(); else location.hash = "#/cliente";
  };
}
function csvDownload(rows, name) {
  const csv = rows.map(r => r.map(v => '"' + String(v ?? "").replaceAll('"', '""') + '"').join(";")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
// Painel do revendedor SEPARADO (página própria #/revendedor), fora da
// área do cliente: guia de preços, link, vendas, lucro e saldo de repasse.
function openReseller() { location.hash = "#/revendedor"; }
function pageRevendedor() {
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Painel do revendedor</div><h2>Suas vendas e seu lucro</h2>
    <p>Área separada do cliente. Quem compra pelo seu link vira <b>cliente MaxFlix</b>:
    conta e assinatura no nome dele. Você acompanha aqui só suas vendas e o lucro a repassar.</p></div>
    ${resellerGuideTable()}
    <div class="panel" id="reseller-panel" style="margin-top:26px"><p class="muted">Carregando seu painel…</p></div>
  </section>`;
}
async function mountRevendedor() {
  const box = $("#reseller-panel"); if (!box) return;
  if (!user) {
    box.innerHTML = `<h3>Entre para abrir seu painel</h3>
      <p class="muted">Crie sua conta ou entre, depois cadastre seu código de revendedor e sua chave Pix.</p>
      <button class="btn" id="reseller-signup">Criar conta</button>
      <button class="outline" id="reseller-login">Entrar</button>`;
    $("#reseller-signup").onclick = () => openAccount("signup");
    $("#reseller-login").onclick = () => openAccount("login");
    return;
  }
  const { data: r } = await supa.from("resellers").select("*").eq("user_id", user.id).maybeSingle();
  if (!r) {
    box.innerHTML = `<h3>Ser revendedor</h3>
      <p>Escolha seu código. Seu link fica assim: <b>site/?ref=seucodigo</b>.
      Você define seu preço a partir do preço mínimo de cada plano (mensal R$ 16,65) e fica com 40% de cada venda pelo seu link (60% MaxFlix).</p>
      <form id="reseller-form"><label>Seu código<input name="code" required pattern="[a-z0-9-]{3,30}" placeholder="ex.: joao-vendas"></label>
      <label>Chave Pix para repasse do lucro<input name="pix_key" required maxlength="120"></label>
      <button class="btn auth-submit">Criar meu link de revendedor</button></form>`;
    $("#reseller-form").onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target);
      const { error } = await supa.from("resellers").insert({ user_id: user.id,
        code: String(f.get("code")).toLowerCase(), pix_key: f.get("pix_key") });
      toast(error ? "Código já usado ou inválido." : "Cadastro aprovado! Seu link já vale, é só divulgar.");
      if (!error) mountRevendedor(); };
    return;
  }
  const { data: sales } = await supa.from("purchases").select("*").eq("reseller_id", r.id)
    .order("paid_at", { ascending: false });
  const list = sales || [];
  const pending = list.filter(x => x.commission_status === "pending")
    .reduce((a, x) => a + x.commission_cents, 0);
  const paidOut = list.filter(x => x.commission_status === "paid")
    .reduce((a, x) => a + x.commission_cents, 0);
  const link = location.origin + location.pathname + "?ref=" + r.code;
  box.innerHTML = `<h3>Seu painel</h3><p>Status: <b>${esc(r.status)}</b>${r.status === "approved" ? " — aprovado, seu link já vale" : r.status === "suspended" ? " — suspenso pelo admin, link pausado" : " — aguardando aprovação do admin para o link valer"}</p>
    <p>Seu link de venda:<br><b>${esc(link)}</b></p>
    <button class="outline" id="copy-link">Copiar link</button>
    <div class="summary-row"><span>Saldo de lucro a receber (repasse Pix)</span><b>${money(pending)}</b></div>
    <div class="summary-row"><span>Próximo repasse (último dia do mês)</span><b>${dateBR(nextPayoutDate())}</b></div>
    <div class="summary-row"><span>Lucro já repassado</span><b>${money(paidOut)}</b></div>
    <div class="summary-row"><span>Vendas pelo seu link</span><b>${list.length}</b></div>
    <p class="fine">Repasse todo último dia do mês: o dono paga seu saldo no Pix cadastrado (<b>${esc(r.pix_key)}</b>) e marca cada venda como repasse pago aqui.</p>
    <h4>Seus preços de venda</h4>
    <p class="fine">Coloque o preço que quiser, a partir do preço mínimo de cada plano. De cada venda: <b>40% seu, 60% MaxFlix</b>.</p>
    <form id="reseller-prices-form">
    ${FALLBACK_PLANS.map(pl => { const cur = validRefPrice(pl, r.prices?.[pl.id]) ? Number(r.prices[pl.id]) : pl.reseller_price_cents;
      return `<label>${esc(pl.name)} — seu preço (preço mínimo ${money(resellerFloor(pl))} — sua parte 40%)
      <input name="price_${pl.id}" type="number" step="0.01" min="${(resellerFloor(pl) / 100).toFixed(2)}" max="999" required
        value="${(cur / 100).toFixed(2)}" data-plan="${pl.id}">
      <span class="fine" id="split_${pl.id}">Você ${money(Math.round(cur * 40 / 100))} · MaxFlix ${money(cur - Math.round(cur * 40 / 100))}</span></label>`; }).join("")}
    <button class="btn auth-submit">Salvar meus preços</button></form>
    <h4>Suas vendas</h4>
    ${list.map(x => `<p>${dateBR(x.paid_at)} · ${esc(planById(x.plan_id)?.name || x.plan_id)} · cliente pagou ${money(x.amount_cents)} · MaxFlix 60% ${money(x.owner_cents)} · <b>seu lucro 40% ${money(x.commission_cents)}</b> · repasse ${esc(x.commission_status === "pending" ? "pendente" : x.commission_status === "paid" ? "pago" : x.commission_status)}</p>`).join("") || "<p>Nenhuma venda ainda. Divulgue seu link.</p>"}`;
  $("#copy-link").onclick = () => { navigator.clipboard.writeText(link); toast("Link copiado."); };
  const pf = $("#reseller-prices-form");
  pf.querySelectorAll("input[data-plan]").forEach(inp => inp.oninput = () => {
    const cents = Math.round(Number(inp.value) * 100);
    const el = $("#split_" + inp.dataset.plan);
    if (el && cents > 0) el.textContent =
      `Você ${money(Math.round(cents * 40 / 100))} · MaxFlix ${money(cents - Math.round(cents * 40 / 100))}`;
  });
  pf.onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target);
    const prices = {};
    for (const pl of FALLBACK_PLANS) {
      const cents = Math.round(Number(f.get("price_" + pl.id)) * 100);
      if (!validRefPrice(pl, cents)) {
        toast(`Preço do ${pl.name} precisa ser no mínimo ${money(resellerFloor(pl))}.`); return; }
      prices[pl.id] = cents;
    }
    const { error } = await supa.from("resellers").update({ prices }).eq("id", r.id);
    toast(error ? "Não salvou: confira os preços (no mínimo o preço mínimo de cada plano)." : "Preços salvos. Seu link já cobra o seu preço.");
    if (!error) mountRevendedor(); };
}
// Agenda de pagamentos dos funcionários/revendedores (só admin): quanto
// pagar pra cada um no último dia do mês, com nome, Pix e ranking de
// melhor vendedor (mais vendas; empate = maior lucro gerado).
function resellerAgenda(purchases, resellers, profiles) {
  const nameBy = Object.fromEntries((profiles || []).map(x => [x.id, x.name]));
  const rows = (resellers || []).map(r => {
    const sales = (purchases || []).filter(x => x.reseller_id === r.id && x.status === "paid");
    const sum = (list) => list.reduce((a, x) => a + (x.commission_cents || 0), 0);
    return { id: r.id, code: r.code, status: r.status, pix_key: r.pix_key,
      name: nameBy[r.user_id] || r.code, sales: sales.length,
      sold_cents: sales.reduce((a, x) => a + (x.amount_cents || 0), 0),
      profit_cents: sum(sales),
      pending_cents: sum(sales.filter(x => x.commission_status === "pending")),
      pending_count: sales.filter(x => x.commission_status === "pending").length,
      paid_cents: sum(sales.filter(x => x.commission_status === "paid")) };
  }).sort((a, b) => b.sales - a.sales || b.profit_cents - a.profit_cents);
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}
async function openAdminClients() {
  const [{ data: purchases }, { data: subs }, { data: resellers }, { data: profiles }] = await Promise.all([
    supa.from("purchases").select("*").order("paid_at", { ascending: false }),
    supa.from("subscriptions").select("*"),
    supa.from("resellers").select("*").order("created_at", { ascending: false }),
    supa.from("profiles").select("id,name")]);
  const subBy = Object.fromEntries((subs || []).map(x => [x.user_id, x]));
  const agenda = resellerAgenda(purchases, resellers, profiles);
  const agendaTotal = agenda.reduce((a, r) => a + r.pending_cents, 0);
  const best = agenda.find(r => r.sales > 0);
  openModal(`<h2>Admin — clientes que compraram</h2>
    <button class="btn" id="export-csv">Exportar CSV</button>
    ${(purchases || []).map(x => `<p><b>${esc(x.customer_name || "—")}</b> ${esc(x.customer_email)} · ${esc(x.plan_id)} · ${money(x.amount_cents)} · ${esc(x.status)} · vence ${dateBR(subBy[x.user_id]?.expires_at)}${x.ref_code ? " · revendedor " + esc(x.ref_code) + " comissão " + money(x.commission_cents) + " (" + esc(x.commission_status) + ")" : ""}
    ${x.commission_status === "pending" ? `<button class="outline small" data-pay="${x.id}">Marcar repasse pago</button>` : ""}</p>`).join("") || "<p>Nenhuma compra ainda.</p>"}
    <h3>📅 Agenda de pagamentos — funcionários/revendedores</h3>
    <p class="fine">Você paga todo <b>último dia do mês</b> (próximo: <b>${dateBR(nextPayoutDate())}</b>),
    no Pix de cada um. Total a pagar: <b>${money(agendaTotal)}</b>.
    ${best ? `🏆 Melhor vendedor: <b>${esc(best.name)}</b> (${esc(best.code)}) — ${best.sales} venda(s), lucro ${money(best.profit_cents)}.` : "Nenhuma venda de revendedor ainda."}</p>
    <button class="outline" id="export-agenda">Exportar agenda CSV</button>
    <div class="table-wrap"><table class="fin-table"><thead><tr>
      <th>#</th><th>Funcionário</th><th>Vendas</th><th>Vendeu</th><th>Lucro dele</th>
      <th>A pagar ${dateBR(nextPayoutDate())}</th><th>Já pago</th><th>Pix</th><th></th></tr></thead>
      <tbody>${agenda.map(r => `<tr><td>${r.sales ? (r.rank === 1 ? "🏆 1º" : r.rank + "º") : "—"}</td>
        <td><b>${esc(r.name)}</b><br><span class="fine">${esc(r.code)} · ${esc(r.status)}</span></td>
        <td>${r.sales}</td><td>${money(r.sold_cents)}</td><td>${money(r.profit_cents)}</td>
        <td><b>${money(r.pending_cents)}</b>${r.pending_count ? `<br><span class="fine">${r.pending_count} venda(s)</span>` : ""}</td>
        <td>${money(r.paid_cents)}</td><td>${esc(r.pix_key || "—")}</td>
        <td>${r.pending_cents > 0 ? `<button class="outline small" data-pay-all="${r.id}">Marcar tudo pago</button>` : "✅ em dia"}</td></tr>`).join("")
        || '<tr><td colspan="9">Nenhum revendedor cadastrado ainda.</td></tr>'}
      </tbody></table></div>
    <h3>Revendedores — guia de preços e repasse</h3>
    ${resellerGuideTable()}
    <p class="fine">Repasse do lucro todo último dia do mês: pague o saldo pendente no Pix do revendedor e clique
    "Marcar repasse pago" em cada venda acima. Cliente da venda é cliente MaxFlix.</p>
    ${(resellers || []).map(r => `<p><b>${esc(r.code)}</b> · ${esc(r.status)} · Pix ${esc(r.pix_key)} · lucro pendente <b>${money((purchases || []).filter(x => x.reseller_id === r.id && x.commission_status === "pending").reduce((a, x) => a + x.commission_cents, 0))}</b>
      ${r.status !== "approved" ? `<button class="outline small" data-approve="${r.id}">Aprovar</button>` : ""}
      ${r.status === "approved" ? `<button class="outline small" data-suspend="${r.id}">Suspender</button>` : ""}</p>`).join("") || "<p>Nenhum revendedor.</p>"}`);
  $("#export-csv").onclick = () => csvDownload(
    [["nome","email","plano","valor","status","vencimento","revendedor","comissao","repasse","data"],
     ...(purchases || []).map(x => [x.customer_name, x.customer_email, x.plan_id,
       (x.amount_cents/100).toFixed(2), x.status, subBy[x.user_id]?.expires_at || "",
       x.ref_code || "", (x.commission_cents/100).toFixed(2), x.commission_status, x.paid_at])],
    "maxflix-clientes.csv");
  $("#export-agenda").onclick = () => csvDownload(
    [["posicao","funcionario","codigo","status","vendas","vendeu","lucro_total","a_pagar","ja_pago","pix","data_pagamento"],
     ...agenda.map(r => [r.rank, r.name, r.code, r.status, r.sales,
       (r.sold_cents/100).toFixed(2), (r.profit_cents/100).toFixed(2),
       (r.pending_cents/100).toFixed(2), (r.paid_cents/100).toFixed(2),
       r.pix_key || "", dateBR(nextPayoutDate())])],
    "maxflix-agenda-pagamentos.csv");
  document.querySelectorAll("[data-pay-all]").forEach(b => b.onclick = async () => {
    const r = agenda.find(x => x.id === b.dataset.payAll);
    if (!confirm(`Marcar ${money(r.pending_cents)} de ${r.name} como pago? Faça isso só depois de enviar o Pix.`)) return;
    await supa.from("purchases").update({ commission_status: "paid",
      commission_paid_at: new Date().toISOString() })
      .eq("reseller_id", r.id).eq("commission_status", "pending");
    openAdminClients(); });
  document.querySelectorAll("[data-pay]").forEach(b => b.onclick = async () => {
    await supa.from("purchases").update({ commission_status: "paid",
      commission_paid_at: new Date().toISOString() }).eq("id", b.dataset.pay); openAdminClients(); });
  document.querySelectorAll("[data-approve]").forEach(b => b.onclick = async () => {
    await supa.from("resellers").update({ status: "approved" }).eq("id", b.dataset.approve); openAdminClients(); });
  document.querySelectorAll("[data-suspend]").forEach(b => b.onclick = async () => {
    await supa.from("resellers").update({ status: "suspended" }).eq("id", b.dataset.suspend); openAdminClients(); });
}


/* ---------- pagamentos: histórico do assinante + financeiro admin ---------- */
async function mountPayHistory() {
  const box = $("#pay-history"); if (!box || !user) return;
  const pendingOrder = localStorage.getItem("maxflix_pending_order");
  if (pendingOrder && !isAdmin()) {
    box.innerHTML = `<div class="pay-status wait" id="pay-status"><b>Pagamento pendente…</b> Conferindo a confirmação no servidor.</div>`;
    pollPayment(pendingOrder);
  }
  try {
    const { data } = await supa.from("orders").select("*")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(20);
    if (!data?.length) return;
    // Histórico recolhido por padrão (guia de minimizar): a tabela enorme
    // não empurra mais o painel/admin (addons) pra baixo. Clica pra abrir,
    // clica de novo pra minimizar. Status de pagamento pendente fica fora,
    // sempre visível. Aberto, rola dentro da caixa sem crescer a página.
    box.innerHTML += `<details class="pay-history-box">
      <summary><span>Histórico de pagamentos <small>(${data.length})</small></span>
      <span class="pay-history-hint">clique para abrir / minimizar</span></summary>
      <div class="table-wrap pay-history-scroll"><table class="fin-table"><thead><tr>
      <th>Data</th><th>Plano</th><th>Valor</th><th>Método</th><th>Status</th></tr></thead>
      <tbody>${data.map(o => `<tr><td>${dateBR(o.created_at)}</td>
        <td>${esc(planById(o.plan_id)?.name || o.plan_id)}</td><td>${money(o.expected_cents)}</td>
        <td>${esc(o.payment_method || "—")}</td>
        <td><span class="status-tag">${esc(PAY_STATE_LABEL[o.state] || o.state)}</span></td></tr>`).join("")}
      </tbody></table></div></details>`;
  } catch { /* histórico aparece após migração de pagamentos */ }
}
async function mountFinanceiro() {
  const box = $("#fin-box"); if (!box) return;
  const form = $("#fin-filter");
  const load = async () => {
    box.innerHTML = "<p class='muted'>Carregando financeiro…</p>";
    const f = form ? new FormData(form) : new FormData();
    try {
      const r = await fn("admin-financeiro", {
        since: f.get("since") ? new Date(f.get("since")).toISOString() : undefined,
        until: f.get("until") ? new Date(f.get("until") + "T23:59:59").toISOString() : undefined });
      const q = String(f.get("q") || "").toLowerCase();
      const tx = (r.purchases || []).filter(x => !q ||
        (x.customer_name + " " + x.customer_email).toLowerCase().includes(q));
      const k = r.kpis;
      box.innerHTML = `<div class="dash">
        ${[["Assinantes ativos", k.active_subscribers], ["Novos (período)", k.new_subscribers],
           ["Vencidas", k.expired], ["Pagamentos pendentes", k.pending_payments],
           ["Pagamentos aprovados", k.approved_payments], ["Receita bruta", money(k.gross_cents)],
           ["Taxas", money(k.fee_cents)], ["Receita líquida", money(k.net_cents)],
           ["Comissões revendedores", money(k.commission_cents)],
           ["Comissão a repassar", money(k.commission_pending_cents)]]
          .map(([l, v]) => `<div class="stat"><small>${l}</small><b>${v}</b></div>`).join("")}
        </div>
        <h4>Vendas por plano</h4>
        <div class="table-wrap"><table class="fin-table"><thead><tr><th>Plano</th><th>Vendas</th><th>Bruto</th></tr></thead>
        <tbody>${Object.entries(r.by_plan).map(([id, v]) =>
          `<tr><td>${esc(planById(id)?.name || id)}</td><td>${v.sales}</td><td>${money(v.gross_cents)}</td></tr>`).join("")}</tbody></table></div>
        <h4>Transações</h4>
        <div class="table-wrap"><table class="fin-table"><thead><tr>
        <th>Data</th><th>Cliente</th><th>Plano</th><th>Bruto</th><th>Taxa</th><th>Líquido</th><th>Status</th></tr></thead>
        <tbody>${tx.map(x => `<tr><td>${dateBR(x.paid_at)}</td>
          <td>${esc(x.customer_name || "—")}<br><small>${esc(x.customer_email)}</small></td>
          <td>${esc(planById(x.plan_id)?.name || x.plan_id)}</td><td>${money(x.amount_cents)}</td>
          <td>${money(x.fee_cents || 0)}</td><td>${money(x.net_cents ?? x.amount_cents)}</td>
          <td><span class="status-tag">${esc(x.status)}</span></td></tr>`).join("") ||
          "<tr><td colspan='7'>Nenhuma transação no período.</td></tr>"}</tbody></table></div>
        ${(r.audit || []).length ? `<h4>Auditoria recente</h4>${r.audit.slice(0, 10).map(a =>
          `<p class="fine">${dateBR(a.created_at)} · ${esc(a.action)} · ${esc(JSON.stringify(a.detail || {}))}</p>`).join("")}` : ""}`;
    } catch (e) {
      box.innerHTML = `<p class="muted">Financeiro indisponível: publique a Edge Function admin-financeiro e rode a migração de pagamentos. (${esc(e.message)})</p>`;
    }
  };
  if (form) form.onsubmit = (e) => { e.preventDefault(); load(); };
  const adj = $("#fin-adjust");
  if (adj) adj.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(adj);
    const st = $("#fin-adjust-status");
    try {
      const r = await fn("admin-financeiro", { action: "adjust",
        email: f.get("email"), days: Number(f.get("days")), reason: f.get("reason") });
      if (st) st.textContent = ` Ajuste aplicado: ${r.email} vence ${dateBR(r.expires_at)}.`;
      toast("Ajuste de acesso registrado na auditoria."); load();
    } catch (err) { if (st) st.textContent = " Falhou: " + err.message; }
  };
  load();
}


/* ---------- teste grátis 1h ---------- */
let trialTimer = null, trialWarned = {};
function stopTrial() { clearInterval(trialTimer); trialTimer = null; }
const fmtCountdown = (sec) => { sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), x = sec % 60;
  const mm = String(m).padStart(2, "0"), ss = String(x).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`; };
// Teste sem cadastro (31/12): visitante assiste na hora; cadastro so
// na compra. Aparelho ganha id local estavel; servidor guarda so hash
// e controla o prazo (1 teste por aparelho a cada 7 dias).
function trialDeviceId() {
  let id = null;
  try { id = localStorage.getItem("maxflix_device_id"); } catch {}
  if (!id || !/^[A-Za-z0-9-]{16,80}$/.test(id)) {
    id = (crypto.randomUUID ? crypto.randomUUID()
      : "dev-" + Date.now().toString(36) + "-" +
        Math.random().toString(36).slice(2, 14));
    safeSetLocal("maxflix_device_id", id);
  }
  return id;
}
function openTrialSignup() {
  // Sem modal de cadastro: direto pro teste. Quem ja assina nao ve o
  // botao (syncTrialButtons); na pagina do teste cai em "acesso completo".
  location.hash = "#/teste";
}
function pageTrial() {
  return `<section class="page wrap section">
    <div class="section-head"><div class="eyebrow">Teste grátis</div>
    <h2>1 hora grátis na MAXFLIX TV</h2>
    <p>Sem cadastro e sem cartão. <b>É simples: escolha um canal e aperte o play</b> — sua 1 hora só começa a contar quando o vídeo reproduzir, e o tempo que falta fica visível na tela. Cadastro só se você decidir assinar.</p></div>
    <div id="trial-box"><p class="muted">Conferindo seu teste…</p></div>
  </section>`;
}
async function mountTrial() {
  const box = $("#trial-box"); if (!box) return;
  if (isAdmin() || activeSub()) {
    box.innerHTML = `<div class="panel"><h3>Você já tem acesso completo</h3>
      <p class="muted">${isAdmin() ? "Conta admin vitalícia." : "Assinatura ativa."} Não precisa de teste.</p>
      <a class="btn" href="#/canais">Assistir agora</a></div>`; return;
  }
  let st;
  try {
    st = await fn("teste-gratis", { action: "start",
      device_id: trialDeviceId(),
      name: localStorage.getItem("maxflix_trial_name") || profile?.name || "",
      ref_code: localStorage.getItem("maxflix_ref") || "",
      fingerprint: navigator.userAgent.slice(0, 80) });
  } catch (e) {
    const m = String(e.message || "");
    // Backend antigo ainda sem trial anonimo (401): nao quebra o teste
    // no ar — canais sao publicos demonstrativos e o prazo local segura
    // a hora neste aparelho ate a funcao nova subir e mandar no servidor.
    if (!user && (m.includes("unauthorized") || e.httpStatus === 401)) {
      let exp = Number(localStorage.getItem("maxflix_trial_local_exp") || 0);
      if (exp && exp <= Date.now()) {
        box.innerHTML = `<div class="player-wrap demo-ended"><div class="player-state">${convertHTML("Seu teste grátis terminou.")}</div></div>`;
        return;
      }
      st = { status: exp ? "active" : "pending", duration_minutes: 60,
        remaining_seconds: exp ? Math.floor((exp - Date.now()) / 1000) : 3600,
        first_play_at: exp ? new Date(exp - 3600000).toISOString() : null,
        anonymous: true, local_fallback: true };
    } else {
    box.innerHTML = `<div class="panel"><h3>${m.includes("trial_already_used") ? "Teste já utilizado" : "Teste indisponível agora"}</h3>
      <p class="muted">${m.includes("trial_already_used")
        ? "Este aparelho já usou o teste grátis. Assine para continuar assistindo sem limite."
        : "Publique a Edge Function teste-gratis e rode a migração do teste para liberar."}</p>
      ${convertHTML("")}</div>`; return;
    }
  }
  if (st.status === "expired" || st.status === "converted") {
    box.innerHTML = `<div class="player-wrap demo-ended"><div class="player-state">${convertHTML(
      st.status === "converted" ? "Você já assinou. Obrigado!" : "Seu teste grátis terminou.")}</div></div>`;
    return;
  }
  // Teste de 1h nao quebra se o dono tirou os demonstrativos da
  // guia: sem lista configurada, ele usa os canais publicos padrao.
  const trialChannels = demoChannels.length ? demoChannels : DEMOS;
  let remaining = st.remaining_seconds, begun = !!st.first_play_at, current = trialChannels[0];
  // Alvo vindo da busca "esta na lista": mira o canal do teste quando
  // ele corresponde; senao mostra o caminho da guia certa, sem
  // prometer reproducao de titulo so de vitrine/assinatura no teste.
  let trialTarget = null;
  try { trialTarget = JSON.parse(sessionStorage.getItem("maxflix_trial_target") || "null"); } catch {}
  const targetDemo = trialTarget && trialChannels.find(d =>
    normTitle(d.name) === normTitle(trialTarget.name) ||
    normTitle(trialTarget.name).includes(normTitle(d.name)));
  if (targetDemo) current = targetDemo;
  const targetGuide = trialTarget && (trialTarget.kind === "movie" ? ["#/filmes", "guia de Filmes"]
    : trialTarget.kind === "series" ? ["#/series", "guia de Séries"]
    : ["#/canais", "guia de Canais"]);
  const targetBanner = trialTarget ? `<div class="panel trial-target">
      <p>Você procurou <b>“${esc(trialTarget.name)}”</b> e ele está na lista da MaxFlix.
      ${targetDemo ? "Já deixamos esse canal selecionado aqui no teste — é só apertar o play."
        : `No teste grátis você assiste aos canais autorizados abaixo; com a assinatura ativa, você encontra esse título na <a href="${targetGuide[0]}">${targetGuide[1]}</a>.`}</p>
    </div>` : "";
  trialWarned = {};
  box.innerHTML = `${targetBanner}
    <div class="player-wrap" id="trial-wrap">
      <video controlsList="nodownload" oncontextmenu="return false" id="trial-video" playsinline></video>
      <div class="player-top"><span class="live-tag">TESTE GRÁTIS</span><span id="trial-now">${esc(current.name)}</span>
        <span class="quality" id="trial-count" title="Tempo restante do teste">⏱ ${fmtCountdown(remaining)}</span></div>
      <div class="demo-warn" id="trial-warn" hidden></div>
      <div class="player-state" id="trial-state"><div>
        <h2>${esc(current.name)}</h2>
        <p class="muted">É simples: escolha um canal abaixo e aperte o play. Seu teste de ${st.duration_minutes >= 60 ? (st.duration_minutes / 60) + " hora" : st.duration_minutes + " minutos"} só começa a contar quando o vídeo reproduzir — sem pressa pra começar.</p>
        <button class="btn pulse-btn" id="trial-play">▶ Começar a assistir</button></div></div>
    </div>
    <p class="trial-remaining" id="trial-remaining" role="status">${begun
      ? `Tempo restante do teste: <b>${fmtCountdown(remaining)}</b>`
      : `Sua 1 hora <b>ainda não começou</b> — pode ler com calma. O relógio só começa na primeira reprodução.`}</p>
    <div class="demo-grid" style="margin-top:20px">${trialChannels.map((d, i) =>
      `<article class="demo-card"><b>${esc(d.name)}</b><p class="muted">${esc(d.cat)}</p>
       <button class="outline" data-trial-ch="${i}">Assistir este canal</button></article>`).join("")}</div>
    <p class="fine">Somente canais autorizados entram no teste de 1 hora. Gostou? <a href="#/planos">Assine a partir de R$ 9,99/mês</a> — cadastro só na compra.</p>`;
  const video = $("#trial-video"), countEl = $("#trial-count"),
    warnEl = $("#trial-warn"), stateEl = $("#trial-state"),
    remainEl = $("#trial-remaining");
  let hlsT = null;
  const attach = async () => {
    if (hlsT) { hlsT.destroy(); hlsT = null; }
    if (!window.Hls && !video.canPlayType("application/vnd.apple.mpegurl")) {
      try { await ensureHls(); } catch { return; } }
    if (window.Hls?.isSupported()) { hlsT = new window.Hls();
      hlsT.loadSource(current.stream); hlsT.attachMedia(video); }
    else if (video.canPlayType("application/vnd.apple.mpegurl")) video.src = current.stream;
  };
  const finish = () => {
    stopTrial(); video.pause(); video.removeAttribute("src"); video.load();
    if (hlsT) { hlsT.destroy(); hlsT = null; }
    $("#trial-wrap")?.classList.add("demo-ended");
    countEl.textContent = "⏱ 00:00"; warnEl.hidden = true;
    if (remainEl) remainEl.innerHTML = "Seu teste terminou. Se gostou, assine quando quiser — sem pressa.";
    stateEl.hidden = false; stateEl.innerHTML = convertHTML("Seu teste grátis terminou.");
  };
  const tick = () => {
    countEl.textContent = "⏱ " + fmtCountdown(remaining);
    if (remainEl) remainEl.innerHTML = `Tempo restante do teste: <b>${fmtCountdown(remaining)}</b>`;
    if (remaining <= 120 && remaining > 0 && !trialWarned["2min"]) {
      trialWarned["2min"] = true;
      warnEl.hidden = false;
      warnEl.innerHTML = `Faltam 2 minutos do teste. Se estiver gostando, <a href="#/planos">assine a partir de R$ 9,99/mês</a> quando quiser — sem pressa.`;
      toast("Faltam 2 minutos do seu teste grátis.");
    } else if (remaining <= 600 && remaining > 120 && !trialWarned["10min"]) {
      trialWarned["10min"] = true;
      warnEl.hidden = false;
      warnEl.innerHTML = `Faltam 10 minutos do teste. Aproveite com calma; se gostar, <a href="#/planos">os planos estão aqui</a>.`;
      toast("Faltam 10 minutos do seu teste grátis.");
    }
    if (remaining <= 0) finish();
  };
  const startClock = (serverRemaining) => {
    remaining = serverRemaining; stopTrial();
    const t0 = Date.now(), r0 = remaining;
    trialTimer = setInterval(() => {
      remaining = r0 - Math.floor((Date.now() - t0) / 1000); tick();
    }, 500); tick();
  };
  if (begun) startClock(remaining); else countEl.textContent = "⏱ " + fmtCountdown(remaining);
  video.addEventListener("playing", async () => {
    stateEl.hidden = true;
    if (begun) return;
    begun = true;
    try {
      const r = await fn("teste-gratis", { action: "begin", device_id: trialDeviceId() });
      startClock(r.remaining_seconds);
    } catch {
      if (st.local_fallback)
        safeSetLocal("maxflix_trial_local_exp", String(Date.now() + remaining * 1000));
      startClock(remaining); }
  });
  const play = () => { stateEl.hidden = true;
    Promise.resolve(attach()).then(() => video.play()).catch(() => {
    stateEl.hidden = false;
    stateEl.innerHTML = `<div><h2>Canal indisponível agora</h2>
      <p class="muted">Tente outro canal do teste; seu tempo não começou e só conta quando reproduzir de verdade.</p></div>`; }); };
  $("#trial-play").onclick = play;
  document.querySelectorAll("[data-trial-ch]").forEach(b => b.onclick = () => {
    current = trialChannels[Number(b.dataset.trialCh)];
    $("#trial-now").textContent = current.name; play();
  });
}
async function mountTrialAdmin() {
  const box = $("#trial-metrics"); if (!box) return;
  const load = async () => {
    try {
      const r = await fn("teste-gratis", { action: "metrics" });
      const form = $("#trial-config-form");
      if (form) { form.minutes.value = String(r.config.minutes);
        form.enabled.checked = r.config.enabled; }
      const m = r.metrics;
      box.innerHTML = `<div class="dash">
        ${[["Testes criados", m.total], ["Ativos agora", m.active],
           ["Aguardando 1ª reprodução", m.pending], ["Expirados", m.expired],
           ["Convertidos em assinatura", m.converted],
           ["Conversão", m.conversion_percent + "%"],
           ["Via revendedor", m.by_reseller]]
          .map(([l, v]) => `<div class="stat"><small>${l}</small><b>${v}</b></div>`).join("")}
        </div>
        <div class="table-wrap"><table class="fin-table"><thead><tr>
        <th>Criado</th><th>Cliente</th><th>Status</th><th>Revendedor</th><th>Vence</th></tr></thead>
        <tbody>${(r.trials || []).map(t => `<tr><td>${dateBR(t.created_at)}</td>
          <td>${esc(t.name || "—")}<br><small>${esc(t.email)}</small></td>
          <td><span class="status-tag">${esc(t.status)}</span></td>
          <td>${esc(t.ref_code || "—")}</td><td>${dateBR(t.expires_at)}</td></tr>`).join("") ||
          "<tr><td colspan='5'>Nenhum teste ainda.</td></tr>"}</tbody></table></div>`;
    } catch (e) {
      box.innerHTML = `<p class="muted">Métricas indisponíveis: publique a Edge Function teste-gratis e rode a migração. (${esc(e.message)})</p>`;
    }
  };
  const form = $("#trial-config-form");
  if (form) form.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(form);
    const st = $("#trial-config-status");
    try {
      const r = await fn("teste-gratis", { action: "config",
        minutes: Number(f.get("minutes")), enabled: f.get("enabled") === "on" });
      if (st) st.textContent = ` Salvo: ${r.config.minutes} min, ${r.config.enabled ? "ativado" : "desativado"}.`;
      toast("Configuração do teste salva."); load();
    } catch (err) { if (st) st.textContent = " Falhou: " + err.message; }
  };
  load();
}


/* ---------- área +18 separada (PIN backend, catálogo isolado) ---------- */
let adultToken = null, adultIdleTimer = null, adultRails = [];
const ADULT_ROUTES = ["adulto", "tv", "canais", "favoritos", "area-cliente"];
function lockAdult(silent) {
  const token = adultToken; adultToken = null; adultRails = [];
  deliveryCache.clear(); // URL adulta em cache nao sobrevive ao bloqueio
  if (nativeEpisodeContext?.adult) nativeEpisodeContext = null;
  clearTimeout(adultIdleTimer); adultIdleTimer = null;
  if (token && user) fn("area-adulta", { action: "lock", session_token: token }).catch(() => {});
  if (!silent && ADULT_ROUTES.includes(route())) render();
}
function armAdultIdle() {
  clearTimeout(adultIdleTimer);
  adultIdleTimer = setTimeout(() => { lockAdult(true);
    toast("Canais +18 bloqueados por inatividade.");
    if (ADULT_ROUTES.includes(route())) render();
  }, 5 * 60 * 1000);
}
["pointerdown","keydown","touchstart"].forEach(ev =>
  addEventListener(ev, () => { if (adultToken && ADULT_ROUTES.includes(route())) armAdultIdle(); }, { passive: true }));
function pageAdulto() {
  return `<section class="page wrap section adult-page">
    <div class="section-head"><div class="eyebrow">Área exclusiva · +18</div>
    <h2>Conteúdo adulto</h2>
    <p>Área separada, discreta e protegida por PIN. Nada aparece antes do desbloqueio.</p></div>
    <div id="adult-box"></div>
  </section>`;
}
const pinField = (name, label) =>
  `<label class="formfield">${label}<input name="${name}" type="password" inputmode="numeric"
    pattern="[0-9]{4}" maxlength="4" autocomplete="off" required placeholder="••••"></label>`;
// PIN rapido (dono 31/12 16:00: "a liberacao do pin na hora de clicar
// demora muito"): o campo aparece NA HORA do clique, sem esperar o
// status do servidor (que roda atras, so pra trocar pra criar-PIN/
// assinatura se precisar); digitou o 4o numero, libera sozinho, sem
// clicar em DESBLOQUEAR. Passar o mouse/tocar no +18 ja esquenta a
// funcao (cold start) e guarda o status por 60s pro clique reusar.
let adultStatusCache = null;
function adultStatus(force = false) {
  if (!force && adultStatusCache && Date.now() - adultStatusCache.at < 60000)
    return adultStatusCache.promise;
  const promise = fn("area-adulta", { action: "status" });
  adultStatusCache = { at: Date.now(), promise };
  promise.catch(() => {
    if (adultStatusCache?.promise === promise) adultStatusCache = null; });
  return promise;
}
function warmAdult() { if (user && !adultToken) adultStatus().catch(() => {}); }
["pointerover", "focusin", "touchstart"].forEach(ev =>
  addEventListener(ev, (e) => {
    if (e.target.closest?.(".adult-chip,[data-adult-unlock]")) warmAdult();
  }, { passive: true }));
function bindPinAutoSubmit(form) {
  const input = form?.querySelector('input[name="pin"]');
  if (!input) return;
  input.focus();
  input.addEventListener("input", () => {
    input.value = input.value.replace(/\D/g, "").slice(0, 4);
    if (input.value.length === 4 && !form.dataset.busy) form.requestSubmit();
  });
}
function pinBusy(form, busy) {
  form.dataset.busy = busy ? "1" : "";
  const btn = form.querySelector("button[type=submit],button.auth-submit");
  if (btn) { btn.disabled = busy;
    btn.textContent = busy ? "LIBERANDO…" : "DESBLOQUEAR"; }
}
// Unlock valida tudo no servidor (assinatura, PIN, bloqueio); sessao
// velha (401 sem ser PIN errado) renova o login e tenta de novo sozinho.
async function unlockAdult(pin, includeCatalog = false) {
  const body = { action: "unlock", pin,
    ...(includeCatalog ? { include_catalog: true } : {}) };
  let r;
  try { r = await fn("area-adulta", body); }
  catch (e) {
    if (e.httpStatus !== 401 || /wrong_pin|pin_locked/.test(e.message || ""))
      throw e;
    await supa.auth.refreshSession();
    r = await fn("area-adulta", body);
  }
  adultToken = r.session_token; armAdultIdle();
  return r;
}
const pinErrorToast = (err) => toast(/pin_locked/.test(err.message || "")
  ? "PIN bloqueado por tentativas. Aguarde 15 minutos ou recupere."
  : /subscription_required/.test(err.message || "")
    ? "Assinatura ativa necessária para a área +18."
    : "PIN incorreto.");
// Senha dos canais adultos na guia de TV: mesmo PIN pessoal da area
// +18 (hash no servidor). Primeira vez: confirma maioridade, cria o
// PIN e ja desbloqueia. Bloqueia ao sair da TV ou apos 5 min parado.
async function openAdultPinModal(onUnlocked) {
  if (adultToken) { armAdultIdle(); onUnlocked?.(); return; }
  if (!user) {
    openModal(`<div class="panel adult-gate"><div class="adult-badge">+18</div>
      <h3>Entre para continuar</h3>
      <p class="muted">Os canais adultos exigem conta, assinatura ativa e
      sua senha (PIN de 4 dígitos).</p>
      <button class="btn" id="adult-pin-login">Entrar</button></div>`);
    $("#adult-pin-login").onclick = () => openAccount("login");
    return;
  }
  const done = () => {
    $("#modal").close();
    toast("🔞 Canais adultos desbloqueados. Bloqueia ao sair da TV ou após 5 min parado.");
    onUnlocked?.();
  };
  const showSetup = () => {
    openModal(`<div class="panel adult-gate"><div class="adult-badge">+18</div>
      <h3>Crie sua senha dos canais adultos</h3>
      <p class="muted">Confirme sua maioridade e crie um PIN pessoal de
      4 dígitos. É ele que libera os canais adultos; fica salvo com hash
      no servidor, nunca em texto puro.</p>
      <form id="adult-pin-setup">
      <label class="check"><input type="checkbox" name="age" required>
        Confirmo que sou maior de 18 anos</label>
      ${pinField("pin", "Crie seu PIN (4 dígitos)")}${pinField("pin2", "Confirme o PIN")}
      <button class="btn auth-submit">CRIAR SENHA E DESBLOQUEAR</button></form></div>`);
    $("#adult-pin-setup").onsubmit = async (e) => { e.preventDefault();
      const f = new FormData(e.target);
      if (f.get("pin") !== f.get("pin2")) return toast("Os PINs não conferem.");
      try {
        await fn("area-adulta", { action: "setup", age_confirmed: true,
          pin: f.get("pin"), pin_confirm: f.get("pin2") });
        adultStatusCache = null;
        await unlockAdult(f.get("pin")); done();
      } catch (err) { toast("Não foi possível criar a senha: " + err.message); } };
  };
  // Campo do PIN na hora, sem esperar o servidor: o status roda atras
  // e so troca a tela (criar PIN/assinatura) se ele ainda nao digitou.
  openModal(`<div class="panel adult-gate"><div class="adult-badge">+18</div>
    <h3>Digite sua senha</h3>
    <p class="muted">PIN de 4 dígitos dos canais adultos. Bloqueia sozinho
    ao sair da TV ou após 5 minutos sem uso.</p>
    <form id="adult-pin-unlock">${pinField("pin", "PIN de 4 dígitos")}
    <button class="btn auth-submit">DESBLOQUEAR</button></form>
    <button class="text-btn" id="adult-pin-recover">Esqueci meu PIN</button></div>`);
  const form = $("#adult-pin-unlock");
  let touched = false;
  form.addEventListener("input", () => { touched = true; });
  form.onsubmit = async (e) => { e.preventDefault();
    if (form.dataset.busy) return;
    pinBusy(form, true);
    try { await unlockAdult(new FormData(form).get("pin")); done(); }
    catch (err) {
      pinBusy(form, false);
      if (/pin_not_set/.test(err.message || "")) return showSetup();
      pinErrorToast(err);
      const input = form.querySelector('input[name="pin"]');
      input.value = ""; input.focus();
    } };
  bindPinAutoSubmit(form);
  $("#adult-pin-recover").onclick = () => {
    $("#modal").close(); location.hash = "#/adulto"; };
  adultStatus().then((st) => {
    if (touched || !document.contains(form)) return;
    if (!st.entitled) {
      openModal(`<div class="panel adult-gate"><div class="adult-badge">+18</div>
        <h3>Assinatura necessária</h3>
        <p class="muted">Os canais adultos são só para assinante ativo maior
        de idade, com senha pessoal.</p>
        <p><a class="btn" href="#/planos" onclick="document.querySelector('#modal').close()">Ver planos</a></p></div>`);
    } else if (!st.has_pin) showSetup();
    else if (st.locked) toast("Muitas tentativas: aguarde o desbloqueio ou recupere o PIN na área +18.");
  }).catch(async () => {
    // Sessao velha: renova e recheca uma vez, sem travar o campo.
    try { await supa.auth.refreshSession(); await adultStatus(true); }
    catch { /* unlock tenta de novo e avisa se falhar */ }
  });
}
async function mountAdulto() {
  const box = $("#adult-box"); if (!box) return;
  if (!user) { box.innerHTML = `<div class="panel adult-gate"><div class="adult-badge">+18</div>
      <h3>Entre para continuar</h3><p class="muted">A área +18 exige conta, assinatura ativa e PIN pessoal.</p>
      <button class="btn" id="adult-login">Entrar</button></div>`;
    $("#adult-login").onclick = () => openAccount("login"); return; }
  if (adultToken) return mountAdultCatalog(box);
  const showSetup = () => {
    box.innerHTML = `<div class="panel adult-gate"><div class="adult-badge">+18</div>
      <h3>Primeiro acesso</h3>
      <p class="muted">Confirme sua maioridade e crie um PIN pessoal de 4 dígitos. Ele fica salvo com hash no servidor, nunca em texto puro.</p>
      <form id="adult-setup">
      <label class="check"><input type="checkbox" name="age" required> Declaro que sou maior de 18 anos e titular desta conta</label>
      ${pinField("pin", "Crie seu PIN (4 dígitos)")}${pinField("pin2", "Confirme o PIN")}
      <button class="btn auth-submit">CRIAR PIN E ENTRAR</button></form></div>`;
    $("#adult-setup").onsubmit = async (e) => { e.preventDefault();
      const f = new FormData(e.target);
      if (f.get("pin") !== f.get("pin2")) return toast("Os PINs não conferem.");
      try { await fn("area-adulta", { action: "setup", age_confirmed: true,
          pin: f.get("pin"), pin_confirm: f.get("pin2") });
        adultStatusCache = null;
        const r = await unlockAdult(f.get("pin"), true);
        mountAdultCatalog(box, r.rails || null);
      } catch (err) { toast("Não foi possível criar o PIN: " + err.message); } };
  };
  // Campo do PIN na hora (status roda atras, so troca a tela se ele
  // ainda nao digitou); 4o numero libera sozinho ja com o catalogo.
  box.innerHTML = `<div class="panel adult-gate"><div class="adult-badge">+18</div>
    <h3>Digite seu PIN</h3>
    <p class="muted">Bloqueia sozinho ao sair desta guia ou após 5 minutos sem uso.</p>
    <form id="adult-unlock">${pinField("pin", "PIN de 4 dígitos")}
    <button class="btn auth-submit">DESBLOQUEAR</button></form>
    <button class="text-btn" id="adult-recover">Esqueci meu PIN</button></div>`;
  const form = $("#adult-unlock");
  let touched = false;
  form.addEventListener("input", () => { touched = true; });
  form.onsubmit = async (e) => { e.preventDefault();
    if (form.dataset.busy) return;
    pinBusy(form, true);
    try { const r = await unlockAdult(new FormData(form).get("pin"), true);
      mountAdultCatalog(box, r.rails || null);
    } catch (err) {
      pinBusy(form, false);
      if (/pin_not_set/.test(err.message || "")) return showSetup();
      pinErrorToast(err);
      const input = form.querySelector('input[name="pin"]');
      input.value = ""; input.focus();
    } };
  bindPinAutoSubmit(form);
  $("#adult-recover").onclick = () => {
    box.innerHTML = `<div class="panel adult-gate"><div class="adult-badge">+18</div>
      <h3>Recuperar PIN</h3>
      <p class="muted">Confirme a senha da sua conta e crie um novo PIN.</p>
      <form id="adult-recover-form">
      <label class="formfield">Senha da conta<input name="password" type="password" required autocomplete="current-password"></label>
      ${pinField("pin", "Novo PIN (4 dígitos)")}${pinField("pin2", "Confirme o novo PIN")}
      <button class="btn auth-submit">TROCAR PIN</button></form>
      <button class="text-btn" id="adult-back">Voltar</button></div>`;
    $("#adult-back").onclick = render;
    $("#adult-recover-form").onsubmit = async (e) => { e.preventDefault();
      const f = new FormData(e.target);
      if (f.get("pin") !== f.get("pin2")) return toast("Os PINs não conferem.");
      try { await fn("area-adulta", { action: "recover", password: f.get("password"),
          pin: f.get("pin"), pin_confirm: f.get("pin2") });
        adultStatusCache = null;
        const r = await unlockAdult(f.get("pin"), true);
        mountAdultCatalog(box, r.rails || null);
      } catch { toast("Senha incorreta ou PIN inválido."); } };
  };
  adultStatus().then((st) => {
    if (touched || !document.contains(form)) return;
    if (!st.entitled) { box.innerHTML = `<div class="panel adult-gate"><div class="adult-badge">+18</div>
        <h3>Assinatura ativa necessária</h3>
        <p class="muted">A área +18 é exclusiva para assinantes ativos maiores de 18 anos.</p>
        <a class="btn" href="#/planos">Ver planos</a></div>`; }
    else if (!st.has_pin) showSetup();
    else if (st.locked) toast("Muitas tentativas: aguarde o desbloqueio ou recupere o PIN.");
  }).catch(async () => {
    try { await supa.auth.refreshSession(); await adultStatus(true); }
    catch { /* unlock tenta de novo e avisa se falhar */ }
  });
}
/* Addons adultos cadastrados na lista geral (Midnight, Porn Tube,
   OnlyPorn, Hanime, JAV...) tambem entram na area +18 depois do PIN:
   fora dela continuam filtrados, e aqui so com sessao +18 validada
   no servidor (heartbeat antes de buscar catalogo e antes do play).
   Sem isso o dono colocava o addon, ele sumia de Filmes/Series pelo
   filtro adulto, mas nunca aparecia na area +18 (print 31/12 16:19). */
async function adultConfigRails(serverRails) {
  const seen = new Set((serverRails || []).map(x =>
    [x.addon, x.category, x.type].map(v => String(v || "").toLowerCase()).join("|")));
  const addons = (await loadAddons()).filter(a =>
    a.enabled && a.rightsConfirmed &&
    (isAdmin() || !a.plans?.length || a.plans.includes(subscription?.plan_id)));
  const perAddon = await Promise.all(addons.map(async (a) => {
    try {
      const manifest = await addonCached(addonManifestCache, a.manifestUrl,
        () => addonFetch(a, "/manifest.json", null, 6000));
      const catalogs = manifest.catalogs || [];
      const context = adultAddonContext(a, manifest);
      const adultAddon = manifest.behaviorHints?.adult === true ||
        isAdultText(context) || /(hanime|\bjav\b)/i.test(context) ||
        catalogs.some(c => isAdultText(adultAddonContext(a, manifest, c)));
      if (!adultAddon) return [];
      // Hentai/anime e catalogos adultos primeiro: cortar nos 4
      // primeiros escondia justamente o Hentai do JAV (8o catalogo)
      // e o Hentai Anime do Midnight (6o).
      const score = (c) => {
        const t = adultAddonContext(a, manifest, c);
        return /(hentai|anime)/i.test(t) ? 0
          : isAdultText(t) ? 1
          : /(recent|new|popular|trending|top)/i.test(t) ? 2 : 3;
      };
      const cats = [...catalogs].sort((x, y) => score(x) - score(y)).slice(0, 8);
      const rails = await Promise.all(cats.map(async (c) => {
        try {
          const metas = (await addonMetas(a, c, "")).slice(0, 60)
            .filter(m => m && m.id && m.name)
            .map(m => ({ id: m.id, name: m.name, poster: m.poster,
              year: m.releaseInfo || m.year, rating: m.imdbRating,
              genres: m.genres || [], description: m.description || "",
              type: c.type }));
          if (!metas.length) return null;
          const rail = { addon_id: "config:" + a.manifestUrl,
            addon: a.name || manifest.name || "Addon +18",
            category: c.name || c.id, type: c.type, metas };
          const key = [rail.addon, rail.category, rail.type]
            .map(v => String(v || "").toLowerCase()).join("|");
          return seen.has(key) ? null : rail;
        } catch { return null; }
      }));
      return rails.filter(Boolean);
    } catch { return []; }
  }));
  return perAddon.flat();
}
async function mountAdultCatalog(box, prefetchedRails = null) {
  box.innerHTML = `<div class="adult-bar"><span class="adult-badge small">+18</span>
      <span class="muted">Área desbloqueada · bloqueia ao sair ou em 5 min sem uso</span>
      <button class="outline small" id="adult-lock">Bloquear agora</button></div>
    <div class="searchbar"><input id="adult-search" placeholder="Buscar no catálogo +18..."></div>
    <div class="chips" id="adult-cats"></div>
    <div id="adult-rails"><p class="muted">Carregando catálogo autorizado…</p></div>`;
  $("#adult-lock").onclick = () => lockAdult();
  try {
    if (prefetchedRails) adultRails = prefetchedRails;
    else {
      const r = await fn("area-adulta", { action: "catalog", session_token: adultToken });
      adultRails = r.rails || [];
    }
  } catch { lockAdult(true); toast("Sessão +18 expirada. Digite o PIN de novo."); render(); return; }
  // Separado (dono 31/12 15:58): porno normal de um lado, hentai/
  // anime do outro, com filtro e secao propria pra cada um.
  // PIN certo libera as duas guias: Hentai e Porn (dono 31/12 16:04).
  const kinds = [["todos", "Todos"], ["hentai", "🔞 Hentai"], ["porno", "🔞 Porn"]];
  let activeCat = "Todas", query = "", configLoading = true,
    activeKind = ["hentai", "porno"].includes(routeParams().get("tipo"))
      ? routeParams().get("tipo") : "todos";
  const draw = () => {
    if (!box.isConnected || !$("#adult-rails")) return;
    const kindRails = adultRails
      .flatMap(x => ["porno", "hentai"].map(kind => ({ ...x, kind,
        metas: x.metas.filter(m =>
          adultKindOf(x.addon, x.category, m.name, m.genres) === kind &&
          !isSlateHiddenTitle(m, x.type, true) &&
          (!query || String(m.name || "").toLowerCase().includes(query))) })))
      .filter(x => x.metas.length &&
        (activeKind === "todos" || x.kind === activeKind));
    // Categoria que nao tem titulo no tipo escolhido sai dos chips e
    // nao fica selecionada zerando a tela (Hentai + PornTube New no
    // print dele mostrava "nenhum conteudo" com catalogo carregado).
    const cats = ["Todas", ...new Set(kindRails.map(x => x.category))];
    if (!cats.includes(activeCat)) activeCat = "Todas";
    $("#adult-cats").innerHTML = kinds.map(([k, label]) =>
      `<button class="chip ${k === activeKind ? "on" : ""}" data-adult-kind="${k}">${label}</button>`).join("")
      + cats.map(c =>
      `<button class="chip ${c === activeCat ? "on" : ""}" data-adult-cat="${esc(c)}">${esc(c)}</button>`).join("");
    document.querySelectorAll("[data-adult-kind]").forEach(b =>
      b.onclick = () => { activeKind = b.dataset.adultKind;
        activeCat = "Todas"; draw(); });
    document.querySelectorAll("[data-adult-cat]").forEach(b =>
      b.onclick = () => { activeCat = b.dataset.adultCat; draw(); });
    const rails = kindRails
      .filter(x => activeCat === "Todas" || x.category === activeCat);
    const railHtml = (x) =>
      `<h4>${esc(x.addon)} · ${esc(x.category)}</h4><div class="rail">` + x.metas.map(m =>
        `<button class="poster" title="${esc(m.name || "")}" data-adult-meta="${esc(x.addon_id)}|${esc(x.type)}|${esc(m.id)}">
          ${posterArt(m.name, m.poster, m.background, m.logo)}
          <div class="poster-meta"><b>${esc(m.name || "Sem título")}</b>
          <small>${esc(m.year || "")}${m.rating ? " · ★ " + esc(m.rating) : ""}</small></div>
        </button>`).join("") + "</div>";
    $("#adult-rails").innerHTML = rails.length
      ? kinds.slice(1).map(([kind, label]) => {
          const group = rails.filter(x => x.kind === kind);
          return group.length
            ? `<h3 class="rail-title">${label}</h3>` + group.map(railHtml).join("") : "";
        }).join("")
      : configLoading
        ? `<p class="muted">Carregando catálogos dos addons adultos…</p>`
        : adultRails.length
        ? `<div class="panel"><h3>Nenhum título nesse filtro</h3>
           <p class="muted">O catálogo +18 está carregado; esse filtro/busca é que não achou título.</p>
           <button class="btn small" data-adult-clear>Limpar filtros</button></div>`
        : `<div class="panel"><h3>Nenhum conteúdo +18 autorizado ainda</h3>
           <p class="muted">O catálogo aparece aqui quando o administrador ativar um addon adulto autorizado no painel.</p></div>`;
    document.querySelector("[data-adult-clear]")?.addEventListener("click", () => {
      activeKind = "todos"; activeCat = "Todas"; query = "";
      const s = $("#adult-search"); if (s) s.value = "";
      draw();
    });
    document.querySelectorAll("[data-adult-meta]").forEach(b => b.onclick = async () => {
      const [addonId, type, id] = b.dataset.adultMeta.split("|");
      const rail = adultRails.find(x => x.addon_id === addonId &&
        x.metas.some(m => String(m.id) === id));
      let meta = rail?.metas.find(m => String(m.id) === id) || {};
      // Ficha +18 igual a de serie/anime normal (dono 31/12 18:42:
      // "os porno ta la em baixo nao ta igual as serie de animes"):
      // mesmo cine-detail, capa a esquerda, selos, botoes, sinopse,
      // temporadas/episodios a direita e elenco depois. Addon da
      // lista geral: busca a ficha completa (fundo, generos, elenco,
      // episodios) com a sessao +18 revalidada antes, como no play.
      let videos = [];
      if (addonId.startsWith("config:")) {
        openModal(`<div class="panel"><h3>Carregando detalhes…</h3></div>`);
        try {
          await fn("area-adulta", { action: "heartbeat",
            session_token: adultToken });
          const a = (await loadAddons()).find(x =>
            x.manifestUrl === addonId.slice("config:".length) &&
            x.enabled && x.rightsConfirmed);
          if (a) {
            const d = await addonFetch(a,
              `/meta/${type}/${encodeURIComponent(id)}.json`, null, 6000);
            if (d.meta && (d.meta.name || d.meta.id)) {
              meta = { ...meta, ...d.meta,
                year: d.meta.releaseInfo || d.meta.year || meta.year,
                rating: d.meta.imdbRating || meta.rating };
              videos = (d.meta.videos || []).filter(v => v.id);
            }
          }
        } catch { /* sem ficha completa: abre com o que o catalogo deu */ }
      }
      const seasons = [...new Set(videos.map(v => v.season)
        .filter(Boolean))].sort((x, y) => x - y);
      const trailer = (meta.trailers || []).find(t => t && (t.source || t.url));
      const trailerUrl = trailer
        ? (trailer.url || "https://www.youtube.com/watch?v=" +
            encodeURIComponent(trailer.source)) : "";
      const markKey = "adulto:" + type + ":" + id;
      const epDate = (v) => {
        const d = v.released ? new Date(v.released) : null;
        return d && !isNaN(d) ? d.toLocaleDateString("pt-BR",
          { day: "numeric", month: "short", year: "numeric" }) : ""; };
      openModal(`<div class="cine-detail cine-modal ${videos.length ? "has-episodes" : ""}">
        ${(meta.background || meta.poster) ? `<img class="cine-bg" src="${esc(meta.background || meta.poster)}" alt="" onerror="this.remove()">` : ""}
        <span class="cine-shade"></span>
        <div class="cine-content">
          ${meta.poster ? `<img class="cine-poster" src="${esc(meta.poster)}" alt="Capa de ${esc(meta.name || "")}" onerror="this.remove()">` : ""}
          <div class="cine-info">
            ${meta.logo ? `<img class="cine-logo" src="${esc(meta.logo)}" alt="${esc(meta.name || "")}" onerror="this.remove()">`
              : `<h2 class="cine-title">${esc(meta.name || "Sem título")}</h2>`}
            <p class="cine-facts">
              ${meta.rating ? `<span class="cine-badge star">★ ${esc(meta.rating)}</span>` : ""}
              ${meta.year ? `<span class="cine-badge">${esc(meta.year)}</span>` : ""}
              ${meta.runtime ? `<span class="cine-badge">${esc(meta.runtime)}</span>` : ""}
              <span class="cine-badge cert">+18</span>
            </p>
            ${(Array.isArray(meta.genres) ? meta.genres : [meta.genres].filter(Boolean)).length ? `<p class="cine-genres">${esc((Array.isArray(meta.genres) ? meta.genres : [meta.genres]).map(genrePt).join(" · "))}</p>` : ""}
            <div class="cine-actions">
              ${!videos.length
                ? `<button class="cine-btn primary" data-adult-stream="${esc(id)}">▶ Assistir</button>` : ""}
              ${trailerUrl ? `<a class="cine-btn" href="${esc(trailerUrl)}" target="_blank" rel="noopener">🎬 Trailer</a>` : ""}
              <button type="button" class="cine-btn ghost ${titleMark("favs", markKey) ? "on" : ""}" data-title-fav>${titleMark("favs", markKey) ? "★ Favorito" : "☆ Favoritar"}</button>
              <button type="button" class="cine-btn ghost ${titleMark("watched", markKey) ? "on" : ""}" data-title-watched>${titleMark("watched", markKey) ? "✓ Já vi" : "○ Já vi"}</button>
              ${rail?.addon ? `<span class="cine-source">${esc(rail.addon)}</span>` : ""}
            </div>
            <p class="cine-overview" data-synopsis>${esc(meta.description || "Sinopse não informada pelo addon.")}</p>
            ${creditLine("Direção", meta.director)}
            ${creditLine("Roteiro", meta.writer)}
            ${creditLine("Produção", meta.production || meta.company || meta.country)}
          </div>
          ${videos.length ? `<aside class="cine-episodes">
            <input type="search" class="cine-ep-search" data-ep-search
              placeholder="Buscar episódio..." aria-label="Buscar episódio">
            ${(() => {
              const epBtn = v => `<button class="episode-row" data-adult-stream="${esc(v.id)}"
                  data-ep-name="${esc(normTitle((v.title || v.name || "") + " " + (v.episode || "")))}"
                  ${!epPlayable(v) ? "disabled" : ""}>
                ${v.thumbnail ? `<img src="${esc(v.thumbnail)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
                  : `<span class="episode-thumb-fallback">▶</span>`}
                <span class="episode-text"><b>${v.episode ? v.episode + ". " : ""}${esc(v.title || v.name || "Episódio")}</b>
                <small>${esc(epDate(v))}${!epPlayable(v) ? ' <span class="upcoming-badge">EM BREVE</span>' : ""}</small></span>
              </button>`;
              const groups = seasons.map(sn => ({ label: `Temporada ${sn}`,
                eps: videos.filter(v => v.season === sn)
                  .sort((x, y) => (x.episode || 0) - (y.episode || 0)) }));
              const extras = videos.filter(v => !v.season);
              if (extras.length && seasons.length) groups.push({ label: "Extras", eps: extras });
              if (!groups.length) return `<div class="episode-rows">${videos.map(epBtn).join("")}</div>`;
              return groups.map((g, gi) => `
                <button type="button" class="season-glass" data-season-toggle="${gi}" aria-expanded="false">
                  <span>${esc(g.label)}</span><small>${g.eps.length} ep.</small>
                  <span class="season-chevron" aria-hidden="true">▾</span></button>
                <div class="season-panel" data-season-panel="${gi}" hidden>
                  <div class="episode-rows">${g.eps.map(epBtn).join("")}</div></div>`).join("");
            })()}
          </aside>` : ""}
        </div>
        <div id="cine-cast-slot">${castSectionHtml(normalizeCast(meta))}</div>
        <div id="adult-player" class="cine-player" hidden>
          <button type="button" class="cine-player-back" data-cine-back
            aria-label="Voltar para as informações">‹ Voltar</button>
          <div id="adult-player-body" class="cine-player-body"></div>
        </div>
      </div>`);
      fillSynopsisPt(document.querySelector("[data-synopsis]"), meta.description);
      document.querySelector("[data-title-fav]")?.addEventListener("click", (e) =>
        toggleTitleMark("favs", markKey, e.currentTarget));
      document.querySelector("[data-title-watched]")?.addEventListener("click", (e) =>
        toggleTitleMark("watched", markKey, e.currentTarget));
      const epSearch = document.querySelector("[data-ep-search]");
      if (epSearch) epSearch.oninput = () => {
        const q = normTitle(epSearch.value);
        document.querySelectorAll(".episode-row").forEach(row => {
          row.style.display = !q || row.dataset.epName.includes(q) ? "" : "none"; });
        if (q) document.querySelectorAll("[data-season-panel]").forEach(x => x.hidden = false);
      };
      document.querySelectorAll("[data-season-toggle]").forEach(btn => btn.onclick = () => {
        const panel = document.querySelector(`[data-season-panel="${btn.dataset.seasonToggle}"]`);
        const opening = panel.hidden;
        document.querySelectorAll("[data-season-panel]").forEach(x => x.hidden = true);
        document.querySelectorAll("[data-season-toggle]").forEach(x => {
          x.setAttribute("aria-expanded", "false"); x.classList.remove("open"); });
        if (opening) { panel.hidden = false;
          btn.setAttribute("aria-expanded", "true"); btn.classList.add("open"); }
      });
      const cinePlayer = $("#adult-player");
      cinePlayer.querySelector("[data-cine-back]").onclick = () => {
        cinePlayer.querySelectorAll("video").forEach(v => {
          try { v.pause(); v.removeAttribute("src"); v.load(); } catch {} });
        $("#adult-player-body").innerHTML = "";
        cinePlayer.hidden = true; };
      // Fonte do episodio/titulo +18, reutilizavel pelo botao
      // Proximo episodio (dono 31/12 18:52): sessao PIN revalidada
      // no servidor a CADA busca, addon da lista geral ou do servidor.
      const fetchAdultStreams = async (streamId) => {
        if (addonId.startsWith("config:")) {
          await fn("area-adulta", { action: "heartbeat",
            session_token: adultToken });
          const a = (await loadAddons()).find(x =>
            x.manifestUrl === addonId.slice("config:".length) &&
            x.enabled && x.rightsConfirmed);
          if (!a) throw new Error("addon_not_authorized");
          const data = await addonFetch(a,
            `/stream/${type}/${encodeURIComponent(streamId)}.json`,
            null, 8000);
          const streams = (data.streams || [])
            .filter(st => /^https:\/\//.test(String(st.url ?? "")) &&
              !st.drm && !st.infoHash)
            .slice(0, 20)
            .map(st => ({ url: st.url, title: st.title || st.name || a.name,
              subtitles: st.subtitles || [],
              behaviorHints: st.behaviorHints ?? null }));
          if (!streams.length) throw new Error("no_authorized_stream");
          return streams;
        }
        const s = await fn("area-adulta", { action: "stream",
          session_token: adultToken, addon_id: addonId, type,
          meta_id: streamId });
        return s.streams || [{ url: s.url, title: s.title }];
      };
      document.querySelectorAll("[data-adult-stream]").forEach(btn =>
        btn.onclick = async () => {
        const slot = $("#adult-player-body");
        cinePlayer.hidden = false;
        slot.innerHTML = cleanLoadingHTML();
        try {
          const streams = await fetchAdultStreams(btn.dataset.adultStream);
          // Contexto de episodio igual serie/anime: sem isto o
          // player (desktop/APK/web) nao tinha Proximo episodio no
          // Hentai/Porn. Titulo sem episodios = sem botao.
          nativeEpisodeContext = videos.length ? {
            meta: { ...meta, id, type }, videos: orderedEpisodes(videos),
            currentId: btn.dataset.adultStream,
            fetchStreams: fetchAdultStreams, adult: true,
            manifestUrl: addonId } : null;
          const episode = episodePayloadInfo(nativeEpisodeContext,
            btn.dataset.adultStream);
          playStreamCandidates(slot, streams,
            { onPlaying: armAdultIdle, meta: { ...meta, id, type },
              episode, adult: true,
              watch: { key: `adulto:${type}:${id}:${btn.dataset.adultStream}`,
                title: meta.name || "", label: episode?.label || "",
                poster: meta.poster || "", type, metaId: id,
                streamId: btn.dataset.adultStream,
                altIds: [btn.dataset.adultStream],
                manifestUrl: addonId, adult: true } });
          armAdultIdle();
        } catch { slot.innerHTML = "<p class='muted cine-player-msg'>Transmissão autorizada indisponível agora.</p>"; }
      });
    });
  };
  $("#adult-search").oninput = (e) => { query = e.target.value.toLowerCase().trim(); draw(); };
  draw();
  // Catalogos dos addons adultos da lista geral entram atras, sem
  // segurar a tela: sessao +18 revalidada no servidor antes de buscar.
  (async () => {
    try {
      await fn("area-adulta", { action: "heartbeat", session_token: adultToken });
      const extra = await adultConfigRails(adultRails);
      if (extra.length && box.isConnected && adultToken)
        adultRails = [...adultRails, ...extra];
    } catch { /* sessao expirada ou addon fora: trilhos do servidor seguem */ }
    configLoading = false;
    draw();
  })();
  // Vídeos incorporados +18: capas só após o PIN (sessão validada no servidor);
  // clicar abre a página interna, que só carrega o iframe com a sessão válida.
  try {
    const er = await fn("embeds", { action: "catalog", adult: true, session_token: adultToken });
    const embeds = er.items || [];
    if (embeds.length && $("#adult-rails")) {
      const sec = document.createElement("div");
      sec.innerHTML = [["hentai", "🔞 Hentai"], ["porno", "🔞 Porn"]]
        .map(([kind, label]) => {
          const group = (activeKind === "todos" || activeKind === kind)
            ? embeds.filter(m =>
              adultKindOf(m.title, m.category, m.provider) === kind) : [];
          return group.length
            ? `<h4>Vídeos incorporados +18 — ${label}</h4><div class="rail embed-rail">` +
              group.map(m => embedPoster(m, true)).join("") + "</div>" : "";
        }).join("");
      box.appendChild(sec); bindEmbedPosters(sec);
    }
  } catch { /* sem embeds +18 ou função em ativação: catálogo de addons segue */ }
}
async function mountAdultAdmin() {
  const box = $("#adult-addon-list"); if (!box) return;
  try {
    const r = await fn("area-adulta", { action: "admin_list" });
    const list = r.addons || [];
    box.innerHTML = list.length ? list.map(a => `<article class="admin-channel" data-adult-row="${esc(a.id)}">
      <div class="admin-channel-main"><div class="admin-channel-head"><b>${esc(a.name)}</b>
      ${a.version ? "v" + esc(a.version) : ""}
      <span class="status-tag ${a.enabled ? "st-imported" : "st-incompatible"}">${a.enabled ? "Ativado" : "Desativado"}</span>
      <span class="status-tag ${a.rights_confirmed ? "st-imported" : "st-pending_authorization"}">${a.rights_confirmed ? "Autorizado" : "Pendente autorização"}</span>
      <small class="muted">disponibilidade: ${esc(a.availability)}</small></div>
      <small class="muted">${esc(a.manifest_url)}</small>
      <label>Nota de licença<input data-adult-license value="${esc(a.license_note || "")}"></label>
      <label>Motivo do bloqueio<input data-adult-block value="${esc(a.block_reason || "")}"></label>
      <fieldset class="plan-perms"><legend>Planos (nenhum = todos os pagos)</legend>
      ${FALLBACK_PLANS.map(p => `<label class="check"><input type="checkbox" data-adult-plan="${p.id}" ${(a.plans || []).includes(p.id) ? "checked" : ""}> ${esc(p.name)}</label>`).join("")}</fieldset>
      <label class="check"><input type="checkbox" data-adult-enabled ${a.enabled ? "checked" : ""}> Ativado</label>
      <label class="check"><input type="checkbox" data-adult-rights ${a.rights_confirmed ? "checked" : ""}> Autorização comercial confirmada</label>
      <p class="channel-actions"><button class="btn small" data-adult-save>Salvar</button>
      <button class="outline small" data-adult-revalidate>Revalidar</button>
      <button class="outline small danger" data-adult-remove>Remover</button></p>
      </div></article>`).join("")
      : "<p class='muted'>Nenhum addon +18 ainda. Adicione um autorizado acima.</p>";
    box.querySelectorAll("[data-adult-row]").forEach(row => {
      const id = row.dataset.adultRow;
      row.querySelector("[data-adult-save]").onclick = async () => {
        await fn("area-adulta", { action: "admin_save", id,
          enabled: row.querySelector("[data-adult-enabled]").checked,
          rights_confirmed: row.querySelector("[data-adult-rights]").checked,
          license_note: row.querySelector("[data-adult-license]").value,
          block_reason: row.querySelector("[data-adult-block]").value,
          plans: [...row.querySelectorAll("[data-adult-plan]:checked")].map(x => x.dataset.adultPlan) });
        toast("Addon +18 salvo."); mountAdultAdmin(); };
      row.querySelector("[data-adult-remove]").onclick = async () => {
        await fn("area-adulta", { action: "admin_remove", id });
        toast("Addon +18 removido."); mountAdultAdmin(); };
      row.querySelector("[data-adult-revalidate]").onclick = async () => {
        const rr = await fn("area-adulta", { action: "admin_revalidate", id });
        toast("Addon +18: " + rr.availability + "."); mountAdultAdmin(); };
    });
  } catch (e) { box.innerHTML = `<p class="muted">Publique a Edge Function area-adulta e rode a migração +18. (${esc(e.message)})</p>`; }
}


/* ---------- vídeos incorporados (iframe/embed oficial) ---------- */
// Capa -> página interna #/assistir; o player original do fornecedor carrega
// em iframe (tela cheia quando suportada), sem baixar vídeo nem extrair
// link de transmissão. A URL só vem do servidor após assinatura ativa;
// no +18, só após maioridade + PIN (sessão adulta), nunca antes.
function embedPoster(m, adult) {
  return `<button class="poster" title="${esc(m.title || "")}" data-embed-open="${esc(m.id)}" data-embed-adult="${adult ? "1" : ""}">
    ${posterArt(m.title, m.poster_url, m.backdrop_url, m.logo_url)}
    <div class="poster-meta"><b>${esc(m.title || "Sem título")}</b>
    <small>${esc(m.category || "Vídeos")}${m.provider ? " · " + esc(m.provider) : ""}</small></div></button>`;
}
function bindEmbedPosters(root = document) {
  root.querySelectorAll("[data-embed-open]").forEach(b => b.onclick = () => {
    location.hash = "#/assistir?id=" + encodeURIComponent(b.dataset.embedOpen) +
      (b.dataset.embedAdult ? "&adulto=1" : ""); });
}
function pageVideos() {
  return `<section class="page wrap section">
    <div class="section-head"><div class="eyebrow">Vídeos incorporados</div>
    <h2>Vídeos</h2><p>Player original do fornecedor, dentro da MAXFLIX TV. Assinante ativo assiste sem sair do site.</p></div>
    <div class="searchbar"><input id="embed-search" placeholder="Buscar vídeo..."></div>
    <div class="chips" id="embed-cats"></div>
    <div id="embed-grid"><p class="muted">Carregando catálogo…</p></div></section>`;
}
async function mountVideos() {
  const grid = $("#embed-grid"); if (!grid) return;
  let items = [];
  try { items = (await fn("embeds", { action: "catalog", adult: false })).items || []; }
  catch { grid.innerHTML = `<div class="panel"><h3>Catálogo em ativação</h3>
    <p class="muted">Os vídeos incorporados aparecem aqui quando o administrador cadastrar URLs oficiais de embed no painel.</p></div>`; return; }
  const cats = ["Todas", ...new Set(items.map(x => x.category || "Vídeos"))];
  let activeCat = "Todas", query = "";
  const draw = () => {
    $("#embed-cats").innerHTML = cats.map(c =>
      `<button class="chip ${c === activeCat ? "active" : ""}" data-embed-cat="${esc(c)}">${esc(c)}</button>`).join("");
    document.querySelectorAll("[data-embed-cat]").forEach(b =>
      b.onclick = () => { activeCat = b.dataset.embedCat; draw(); });
    const list = items.filter(x => (activeCat === "Todas" || x.category === activeCat) &&
      (!query || String(x.title || "").toLowerCase().includes(query)));
    grid.innerHTML = list.length
      ? `<div class="rail embed-rail">` + list.map(m => embedPoster(m, false)).join("") + "</div>"
      : `<div class="panel"><h3>Nenhum vídeo incorporado ainda</h3>
         <p class="muted">O catálogo aparece aqui quando o administrador cadastrar um embed autorizado no painel.</p></div>`;
    bindEmbedPosters(grid);
  };
  $("#embed-search").oninput = (e) => { query = e.target.value.toLowerCase().trim(); draw(); };
  draw();
}
function pageAssistir() {
  const adult = routeParams().get("adulto") === "1";
  return `<section class="page wrap section ${adult ? "adult-page" : ""}">
    <p><a class="text-btn" href="${adult ? "#/adulto" : "#/videos"}">← Voltar</a></p>
    <div id="embed-player-box"><p class="muted">Conferindo seu acesso…</p></div></section>`;
}
async function mountAssistir() {
  const box = $("#embed-player-box"); if (!box) return;
  const id = routeParams().get("id") || "";
  const adult = routeParams().get("adulto") === "1";
  // +18: nenhum player (nem capa) carrega antes de maioridade+assinatura+PIN.
  if (adult && !adultToken) {
    box.innerHTML = `<div class="panel adult-gate"><div class="adult-badge">+18</div>
      <h3>Desbloqueie a área +18</h3>
      <p class="muted">Este vídeo exige maioridade confirmada, assinatura ativa e seu PIN pessoal antes de carregar.</p>
      <a class="btn" href="#/adulto">Ir para a área +18</a></div>`; return;
  }
  if (!user) {
    box.innerHTML = `<div class="panel"><h3>Entre para assistir</h3>
      <p class="muted">Os vídeos incorporados são para assinantes ativos.</p>
      <button class="btn" id="embed-login">Entrar</button>
      <a class="outline" href="#/planos">Ver planos</a></div>`;
    $("#embed-login").onclick = () => openAccount("login"); return;
  }
  let r;
  try { r = await fn("embeds", { action: "play", id, session_token: adultToken }); }
  catch (err) {
    const m = String(err.message || "");
    box.innerHTML = m.includes("adult_locked")
      ? `<div class="panel adult-gate"><div class="adult-badge">+18</div>
         <h3>Sessão +18 expirada</h3><p class="muted">Digite seu PIN de novo para continuar.</p>
         <a class="btn" href="#/adulto">Desbloquear</a></div>`
      : m.includes("subscription_required") || m.includes("plan_not_allowed")
      ? `<div class="panel"><h3>Assinatura ativa necessária</h3>
         <p class="muted">Este vídeo é exclusivo para assinantes${m.includes("plan_not_allowed") ? " do plano dele" : ""}.</p>
         <a class="btn" href="#/planos">Ver planos</a></div>`
      : `<div class="panel"><h3>Vídeo indisponível</h3>
         <p class="muted">Este embed não está ativado/autorizado agora.</p>
         <a class="outline" href="#/videos">Voltar aos vídeos</a></div>`;
    return;
  }
  // Player original do fornecedor em iframe: respeita as restrições de
  // incorporação dele; tela cheia só quando ele suporta/permita.
  destroyEmbedPlayer(); // nunca dois players incorporados juntos
  box.innerHTML = `<div class="section-head"><div class="eyebrow">${esc(r.category || "Vídeos")}${r.provider ? " · " + esc(r.provider) : ""}</div>
    <h2>${esc(r.title || "Vídeo")}</h2>
    ${r.description ? `<p>${esc(r.description)}</p>` : ""}</div>
    <div class="player-wrap embed-wrap" id="embed-wrap">
      <iframe class="embed-frame" src="${esc(r.embed_url)}" title="${esc(r.title || "Vídeo incorporado")}"
        loading="lazy" decoding="async" referrerpolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-forms allow-popups"
        allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowfullscreen></iframe>
      <button class="fs-toggle fs-exit-overlay" id="embed-exit-fullscreen" aria-label="Diminuir tela">⤢ Diminuir tela</button></div>
    <p style="margin-top:14px"><button class="btn" id="embed-fullscreen">⛶ Tela cheia</button>
    <span class="muted">Player oficial do fornecedor incorporado; se ele bloquear a incorporação, o vídeo não carrega aqui.</span></p>`;
  $("#embed-fullscreen").onclick = () => {
    const w = $("#embed-wrap");
    if (document.fullscreenElement) { document.exitFullscreen?.(); return; }
    if (w?.requestFullscreen) w.requestFullscreen().catch(() =>
      toast("Tela cheia não suportada neste aparelho/fornecedor."));
    else toast("Tela cheia não suportada neste aparelho/fornecedor.");
  };
  $("#embed-exit-fullscreen").onclick = () => document.exitFullscreen?.();
  if (adult) armAdultIdle();
}
async function mountEmbedAdmin() {
  const box = $("#embed-list"); if (!box) return;
  try {
    const r = await fn("embeds", { action: "admin_list" });
    const list = r.items || [];
    box.innerHTML = list.length ? list.map(a => `<article class="admin-channel" data-embed-row="${esc(a.id)}">
      <div class="admin-channel-main"><div class="admin-channel-head"><b>${esc(a.title)}</b>
      ${a.adult ? '<span class="adult-badge small">+18</span>' : ""}
      <span class="status-tag ${a.enabled ? "st-imported" : "st-incompatible"}">${a.enabled ? "Ativado" : "Desativado"}</span>
      <span class="status-tag ${a.rights_confirmed ? "st-imported" : "st-pending_authorization"}">${a.rights_confirmed ? "Embed comercial confirmado" : "Pendente confirmação"}</span>
      <small class="muted">disponibilidade: ${esc(a.availability || "unknown")}</small></div>
      <div class="admin-channel-fields">
      <label>Título<input data-embed-title value="${esc(a.title)}"></label>
      <label>URL de embed<input data-embed-url value="${esc(a.embed_url)}"></label>
      <label>Fornecedor<input data-embed-provider value="${esc(a.provider || "")}"></label>
      <label>Capa<input data-embed-poster value="${esc(a.poster_url || "")}"></label>
      <label>Categoria<input data-embed-category value="${esc(a.category || "Vídeos")}"></label>
      <label>Nota de licença<input data-embed-license value="${esc(a.license_note || "")}"></label></div>
      <label>Descrição<textarea data-embed-desc rows="2">${esc(a.description || "")}</textarea></label>
      <fieldset class="plan-perms"><legend>Planos (nenhum = todos os pagos)</legend>
      ${FALLBACK_PLANS.map(p => `<label class="check"><input type="checkbox" data-embed-plan="${p.id}" ${(a.plans || []).includes(p.id) ? "checked" : ""}> ${esc(p.name)}</label>`).join("")}</fieldset>
      <label class="check"><input type="checkbox" data-embed-adult ${a.adult ? "checked" : ""}> Conteúdo +18 (PIN antes de carregar)</label>
      <label class="check"><input type="checkbox" data-embed-enabled ${a.enabled ? "checked" : ""}> Ativado</label>
      <label class="check"><input type="checkbox" data-embed-rights ${a.rights_confirmed ? "checked" : ""}> Fornecedor permite incorporação e uso comercial</label>
      <p class="channel-actions"><button class="btn small" data-embed-save>Salvar</button>
      <button class="outline small danger" data-embed-remove>Remover</button></p>
      </div></article>`).join("")
      : "<p class='muted'>Nenhum vídeo incorporado ainda. Adicione um embed autorizado acima ou importe o catálogo JSON.</p>";
    box.querySelectorAll("[data-embed-row]").forEach(row => {
      const id = row.dataset.embedRow;
      row.querySelector("[data-embed-save]").onclick = async () => {
        try { await fn("embeds", { action: "admin_save", id, item: {
          title: row.querySelector("[data-embed-title]").value,
          embed_url: row.querySelector("[data-embed-url]").value,
          provider: row.querySelector("[data-embed-provider]").value,
          poster_url: row.querySelector("[data-embed-poster]").value,
          category: row.querySelector("[data-embed-category]").value,
          description: row.querySelector("[data-embed-desc]").value,
          license_note: row.querySelector("[data-embed-license]").value,
          adult: row.querySelector("[data-embed-adult]").checked,
          enabled: row.querySelector("[data-embed-enabled]").checked,
          rights_confirmed: row.querySelector("[data-embed-rights]").checked,
          plans: [...row.querySelectorAll("[data-embed-plan]:checked")].map(x => x.dataset.embedPlan) } });
          toast("Vídeo incorporado salvo."); mountEmbedAdmin();
        } catch (err) { toast("Não salvou: " + err.message); } };
      row.querySelector("[data-embed-remove]").onclick = async () => {
        await fn("embeds", { action: "admin_remove", id });
        toast("Vídeo incorporado removido."); mountEmbedAdmin(); };
    });
  } catch (e) { box.innerHTML = `<p class="muted">Publique a Edge Function embeds e rode a migração de embeds. (${esc(e.message)})</p>`; }
}

/* ---------- Jogos (ordem dele 31/12 14:32) ----------
   Pagina antes de Configuracoes com os jogos de hoje e dos proximos
   dias e o canal que vai passar, sempre atualizada da Guia de Jogos
   (canais "15:45 Braga x Academico") + EPG esportiva. Sem inventar
   jogo nem canal: sem dado na guia/EPG, a pagina diz sem dado. */
const normGame = (v) => String(v || "").toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
function parseGameChannel(i, nowMs = Date.now()) {
  const where = normGame(`${i?.group_name || ""} ${i?.category || ""}`);
  if (!where.includes("guia de jogos")) return null;
  const m = String(i.name || "").match(/(\d{1,2}):(\d{2})\s*[^\p{L}\p{N}]*\s*(.+)$/u);
  if (!m) return null;
  const title = m[3].replace(/^[^\p{L}\p{N}]+/u, "").trim();
  if (!title) return null;
  const start = new Date(nowMs);
  start.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return { title, start: start.getTime(), end: start.getTime() + 150 * 60000,
    channels: [{ id: i.id, name: "Guia de Jogos", logo_url: i.logo_url || "",
      availability: i.availability || "unknown", accessible: i.accessible }],
    source: "Guia de Jogos" };
}
const isSportsChannel = (i) => /esporte|sport|premiere|espn|combate|band ?sports|xsports|caze|goat|nba|tnt sports|fox sports/.test(
  normGame(`${i?.category || ""} ${i?.group_name || ""} ${i?.name || ""}`));
const isGameTitle = (t) => !/^vt\b/i.test(t || "") &&
  (/\sx\s/i.test(t || "") ||
   /^(nfl|nba|nhl|ufc|formula|f1|gp |corrida|boxe|mma)\b/i.test(normGame(t)));
function buildGames(channels, guide, nowMs = Date.now()) {
  const horizon = nowMs + 7 * 24 * 3600e3, byKey = new Map();
  const add = (g) => {
    if (!g || g.end < nowMs - 3 * 3600e3 || g.start > horizon) return;
    const k = normGame(g.title) + "|" + Math.round(g.start / 600000);
    const old = byKey.get(k);
    if (!old) { byKey.set(k, g); return; }
    for (const c of g.channels)
      if (!old.channels.some((x) => String(x.id) === String(c.id)))
        old.channels.push(c);
    if (g.source === "Guia de Jogos") old.source = g.source;
  };
  for (const i of channels || []) {
    if (!i || i.adult || i.availability === "offline") continue;
    add(parseGameChannel(i, nowMs));
    if (!isSportsChannel(i)) continue;
    const rows = [i.epg_id, i.tvg_id, i.display_name, i.name]
      .map(epgKeyOf).map((k) => guide?.[k]).find((r) => r?.length) || [];
    for (const [title, startMin, endMin] of rows) {
      if (!isGameTitle(title) || (endMin - startMin) < 45) continue;
      add({ title: String(title).trim(), start: startMin * 60000,
        end: endMin * 60000, source: "Programação esportiva",
        channels: [{ id: i.id,
          name: i.display_name || cleanDisplayName(i.name),
          logo_url: i.logo_url || "",
          availability: i.availability || "unknown",
          accessible: i.accessible }] });
    }
  }
  return [...byKey.values()].sort((a, b) => a.start - b.start).slice(0, 140);
}
function pageJogos() {
  return `<section class="page games-page">
    <div class="games-hero">
      <p class="eyebrow">⚽ Guia de Jogos · sempre atualizada</p>
      <h1>Jogos de hoje e da semana</h1>
      <p>Horário, times e o canal que vai passar. Tocou no jogo, abre o canal.</p>
      <div class="games-tools">
        <div class="chips" id="games-filters" role="tablist" aria-label="Filtrar jogos">
          <button class="chip on" data-games-filter="todos">Todos</button>
          <button class="chip" data-games-filter="hoje">Hoje</button>
          <button class="chip" data-games-filter="aovivo">🔴 Ao vivo</button>
        </div>
        <button class="outline small" id="games-refresh" type="button">↻ Atualizar</button>
      </div>
      <p class="games-updated" id="games-updated" role="status">Carregando a guia de jogos…</p>
    </div>
    <div id="games-list"><div class="games-empty">Carregando jogos…</div></div>
  </section>`;
}
async function mountJogos() {
  const box = $("#games-list"); if (!box) return;
  let games = [], filter = "todos";
  const dayKey = (t) => new Date(t).toLocaleDateString("en-CA");
  const dayLabel = (t) => {
    const today = dayKey(Date.now()), tomorrow = dayKey(Date.now() + 86400e3);
    if (dayKey(t) === today) return "Hoje";
    if (dayKey(t) === tomorrow) return "Amanhã";
    const s = new Date(t).toLocaleDateString("pt-BR",
      { weekday: "long", day: "2-digit", month: "2-digit" });
    return s[0].toUpperCase() + s.slice(1);
  };
  const hm = (t) => new Date(t).toLocaleTimeString("pt-BR",
    { hour: "2-digit", minute: "2-digit" });
  const draw = () => {
    if (!box.isConnected) return;
    const now = Date.now();
    const list = games.filter((g) => filter === "todos" ? true
      : filter === "hoje" ? dayKey(g.start) === dayKey(now)
      : g.start <= now && now < g.end);
    if (!list.length) {
      box.innerHTML = `<div class="games-empty"><b>Sem dado de jogo ${
        filter === "aovivo" ? "ao vivo agora" : "neste filtro"}</b>
        <p>A guia ainda não publicou partida aqui. Atualiza sozinha quando entrar jogo novo.</p></div>`;
      return;
    }
    let html = "", lastDay = "";
    for (const g of list) {
      const day = dayLabel(g.start);
      if (day !== lastDay) { lastDay = day;
        html += `<h2 class="games-day">${esc(day)}</h2><div class="games-grid">`; }
      const live = g.start <= now && now < g.end, done = now >= g.end;
      const [home, away] = g.title.split(/\s+x\s+/i);
      const main = g.channels.find((c) => c.availability === "online")
        || g.channels[0];
      // Card igual filme/serie (dono 31/12 15:48): capa no tamanho
      // das outras guias, nada de banner enorme tampando a tela.
      const hue = [...g.title].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
      const logo = cleanLogoUrl(main.logo_url || "");
      html += `<article class="game-card ${live ? "live" : ""} ${done ? "done" : ""}"
          style="--gh:${hue}">
        <div class="game-art">
          <span class="game-ball" aria-hidden="true">⚽</span>
          <span class="game-status">${live ? "🔴 AO VIVO" : done ? "Encerrado" : esc(day)}</span>
          <span class="game-time">${hm(g.start)}</span>
          <div class="game-teams">${away
            ? `<b>${esc(home)}</b><span class="game-vs">×</span><b>${esc(away)}</b>`
            : `<b>${esc(g.title)}</b>`}</div>
          ${logo ? `<img class="game-logo" src="${esc(logo)}" alt=""
            loading="lazy" decoding="async" onerror="this.remove()">` : ""}
        </div>
        <div class="game-meta">
          <p class="game-channel">📺 ${g.channels.map((c) => esc(c.name)).join(" · ")}</p>
          <button class="btn small game-play" data-game-channel="${esc(main.id)}"
            ${done ? "disabled" : ""}>${live ? "▶ Assistir ao vivo"
              : done ? "Jogo encerrado" : "▶ Abrir canal"}</button>
        </div>
      </article>`;
      const next = list[list.indexOf(g) + 1];
      if (!next || dayLabel(next.start) !== day) html += "</div>";
    }
    box.innerHTML = html;
    box.querySelectorAll("[data-game-channel]").forEach((b) =>
      b.onclick = () => playChannelInline(b.dataset.gameChannel));
  };
  const load = async (force = false) => {
    const note = $("#games-updated");
    if (note) note.textContent = "Atualizando a guia de jogos…";
    try {
      if (force) { epgGuidePromise = null; channelCatalog = null;
        catalog = catalog.filter((i) => i.kind !== "channel"); }
      const [channels, guide] = await Promise.all([
        ensureChannels(), loadEpgGuide().catch(() => ({}))]);
      games = buildGames(channels, guide);
      if (note) note.textContent = games.length
        ? `${games.length} jogos na guia · atualizado às ${hm(Date.now())} · além da programação publicada, sem dado ainda`
        : "Sem dado de jogo publicado na guia agora.";
    } catch {
      games = [];
      if (note) note.textContent = "Não consegui carregar a guia agora.";
    }
    draw();
  };
  document.querySelectorAll("[data-games-filter]").forEach((b) =>
    b.onclick = () => { filter = b.dataset.gamesFilter;
      document.querySelectorAll("[data-games-filter]").forEach((x) =>
        x.classList.toggle("on", x === b)); draw(); });
  $("#games-refresh").onclick = () => load(true);
  await load();
  const timer = setInterval(() => {
    if (!box.isConnected || route() !== "jogos") { clearInterval(timer); return; }
    load(true);
  }, 5 * 60000);
}

/* ===== Controle da TV 100% (dono 31/12/2026 14:53) =====
   Navegacao completa so com setas + OK + Voltar, sem mouse/toque:
   guias do topo, guia de canais, busca, ficha, Jogos, Area do
   Cliente e player. O foco anda pelo elemento visivel mais proximo
   na direcao da seta (navegacao espacial), sempre com anel visivel
   (html.remote-nav). Vale no APK (WebView), Smart TV e teclado.
   Pontes pro nativo: MaxFlixRemoteOk/Menu/Search/Back. */
const remoteNav = (() => {
  let active = false, lastFocus = null, opener = null;
  const SEL = "a[href],button:not([disabled]),input:not([type=hidden])"
    + ":not([disabled]),select:not([disabled]),textarea:not([disabled])"
    + ",summary,[tabindex]:not([tabindex='-1'])";
  const isTv = () => window.MaxFlixDeviceMode === "tv"
    || /MaxFlixTV\/[\d.]+ \(tv\)/.test(navigator.userAgent || "");
  const visible = (el) => {
    if (!el || el.disabled || el.closest("[hidden],[aria-hidden='true']"))
      return false;
    if (el.classList.contains("rail-arrow")) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden"
      && cs.opacity !== "0";
  };
  const scope = () => {
    const dlg = $("dialog[open]");
    if (dlg) return dlg;
    const cine = $(".cine-player:not([hidden])");
    if (cine && visible(cine)) return cine;
    return document;
  };
  const candidates = () =>
    [...scope().querySelectorAll(SEL)].filter(visible);
  const focusEl = (el) => {
    if (!el) return false;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest", inline: "nearest",
      behavior: "smooth" });
    lastFocus = el;
    return document.activeElement === el;
  };
  const activate = () => {
    if (!active) {
      active = true;
      document.documentElement.classList.add("remote-nav");
    }
  };
  const preferred = () => {
    const r = typeof route === "function" ? route() : "";
    const sels = r === "tv" || r === "canais" || r === "favoritos"
      || r === "area-cliente"
      ? [".tv-row.on [data-tv-uid]", "[data-tv-uid]", "#cat-search"]
      : r === "jogos"
        ? ["[data-game-channel]", "[data-games-filter]"]
        : r === "filmes" || r === "series"
          ? [".show-card", ".poster", "#show-search"]
          : ["#app .btn", "#app .poster", "#app a[href]", "#app button"];
    for (const s of sels) {
      const el = [...document.querySelectorAll(s)].find(visible);
      if (el) return el;
    }
    return candidates()[0] || null;
  };
  const ensureFocus = () => {
    const cur = document.activeElement;
    if (cur && cur !== document.body && visible(cur)
        && scope().contains(cur)) { lastFocus = cur; return cur; }
    if (lastFocus?.isConnected && visible(lastFocus)
        && scope().contains(lastFocus)) { focusEl(lastFocus); return lastFocus; }
    const el = preferred();
    if (el) focusEl(el);
    return el;
  };
  const move = (dir) => {
    activate();
    const cur = ensureFocus();
    if (!cur) return;
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;
    for (const el of candidates()) {
      if (el === cur || cur.contains(el) || el.contains(cur)) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      const dx = bx - ax, dy = by - ay;
      let primary, perp;
      if (dir === "left") { primary = -dx; perp = Math.abs(dy); }
      else if (dir === "right") { primary = dx; perp = Math.abs(dy); }
      else if (dir === "up") { primary = -dy; perp = Math.abs(dx); }
      else { primary = dy; perp = Math.abs(dx); }
      if (primary <= 4) continue;
      // Sobreposicao no eixo perpendicular = mesma linha/coluna: bonus.
      const overlap = (dir === "left" || dir === "right")
        ? Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
        : Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      const score = primary + perp * 2.2 - overlap * 1.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) focusEl(best);
    else if (dir === "down" || dir === "up") {
      // Sem candidato na direcao: rola a pagina e tenta de novo,
      // pra alcancar o que esta fora da tela (rodape, mais capas).
      const scroller = $("#app");
      const before = scroller ? scroller.scrollTop : window.scrollY;
      const delta = (dir === "down" ? 1 : -1)
        * Math.round(innerHeight * 0.7);
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 8)
        scroller.scrollBy({ top: delta, behavior: "smooth" });
      else window.scrollBy({ top: delta, behavior: "smooth" });
      setTimeout(() => {
        const after = scroller ? scroller.scrollTop : window.scrollY;
        if (Math.abs(after - before) > 4) move(dir);
      }, 280);
    }
  };
  const typingEl = (el) => el && (el.tagName === "TEXTAREA"
    || el.tagName === "SELECT"
    || (el.tagName === "INPUT"
      && !["button", "submit", "checkbox", "radio", "range"]
        .includes(el.type)));
  const ok = () => {
    activate();
    const cur = document.activeElement;
    if (!cur || cur === document.body) { ensureFocus(); return true; }
    if (typingEl(cur)) return false; // teclado/lista nativa do Android
    if (cur.tagName === "INPUT" && cur.type === "range") return false;
    cur.click();
    return true;
  };
  const back = () => {
    const dlg = $("dialog[open]");
    if (dlg) { dlg.close(); return true; }
    const cineBack = $("[data-cine-back]");
    const cine = $(".cine-player:not([hidden])");
    if (cine && visible(cine) && cineBack) { cineBack.click(); return true; }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      // Mesmo clique ja cai na guia inicial, sem 2o voltar.
      if (["tv", "canais", "favoritos"].includes(route()))
        tvGuide?.backToGuide?.();
      return true;
    }
    const cur = document.activeElement;
    if (typingEl(cur)) {
      cur.blur();
      // Na TV, mesmo clique ja volta pra guia inicial de canais.
      if (["tv", "canais", "favoritos"].includes(route())
          && tvGuide?.backToGuide?.()) { activate(); return true; }
      const nav = [...document.querySelectorAll(
        ".top-nav a.active,.mobile-nav a.active,#main-nav a.active")]
        .find(visible) || preferred();
      if (nav) focusEl(nav);
      return true;
    }
    // TV com canal aberto: voltar retorna pra guia inicial de canais
    // (mostra a lista / sai do imersivo / foca o canal atual) sem
    // sair do app nem fechar o canal. Antes caia no historico/sair
    // (dono 01/01 00:01).
    if (["tv", "canais", "favoritos"].includes(route())) {
      const changed = tvGuide?.backToGuide?.();
      activate();
      // Ja estava na guia inicial: sinaliza sair do app num voltar
      // so, sem atravessar o historico de paginas (dono 01/01 01:18).
      return changed ? true : "exit";
    }
    // Apps (APK/desktop): voltar de tela interna cai direto na
    // guia-mae num clique so, sem atravessar o historico de hashes
    // pagina por pagina (dono 01/01 11:46). Site no navegador nao
    // muda: Escape continua sem navegar.
    if (nativePlayer()) {
      const r = route();
      const parent = {
        filme: "filmes", serie: "series", plataforma: "plataformas",
        assistir: routeParams().get("adulto") === "1" ? "adulto" : "videos",
        checkout: "planos", cliente: "configuracoes",
        revendedor: "revendedores",
      }[r] || "tv";
      location.hash = "#/" + parent;
      return true;
    }
    return false;
  };
  const menu = () => {
    activate();
    const nav = [...document.querySelectorAll(
        ".top-nav a.active,.mobile-nav a.active,#main-nav a.active")]
        .find(visible)
      || [...document.querySelectorAll(
        ".top-nav a,.mobile-nav a,#main-nav a")].find(visible);
    if (nav) focusEl(nav);
    return true;
  };
  const search = () => {
    activate();
    const input = ["#cat-search", "#show-search", "#top-search-input"]
      .map((s) => $(s)).find(visible);
    if (input) focusEl(input);
    return true;
  };
  document.addEventListener("keydown", (ev) => {
    const dir = { ArrowLeft: "left", ArrowRight: "right",
      ArrowUp: "up", ArrowDown: "down" }[ev.key];
    const cur = document.activeElement;
    if (dir) {
      // Digitando: esquerda/direita move o cursor; cima/baixo sai
      // do campo pra lista/guias. Volume (range): esq/dir ajusta.
      if (typingEl(cur) && (dir === "left" || dir === "right")) return;
      if (cur?.tagName === "INPUT" && cur.type === "range"
          && (dir === "left" || dir === "right")) return;
      if (cur?.tagName === "SELECT" && ev.altKey) return;
      ev.preventDefault();
      ev.stopPropagation();
      move(dir);
      return;
    }
    if (ev.key === "Enter" && cur && cur !== document.body
        && !typingEl(cur)
        && !["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA"]
          .includes(cur.tagName)) {
      ev.preventDefault(); cur.click();
    } else if (ev.key === "Escape") {
      if (back()) ev.preventDefault();
    } else if (ev.key === " " && active && cur
        && !typingEl(cur)
        && !["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA"]
          .includes(cur.tagName)) {
      ev.preventDefault(); cur.click();
    }
  }, true);
  document.addEventListener("focusin", (e) => {
    if (e.target && e.target !== document.body) lastFocus = e.target;
  });
  // Ficha/modal: foco entra no Assistir (ou 1o botao) e volta pra
  // capa que abriu quando fecha.
  const modal = $("#modal");
  if (modal) {
    new MutationObserver(() => {
      if (modal.open) {
        opener = document.activeElement !== document.body
          ? document.activeElement : opener;
        setTimeout(() => {
          const el = [...modal.querySelectorAll(
            ".cine-btn.primary,[data-adult-stream],.btn,button,a[href],input")]
            .find(visible);
          if (el && (active || isTv())) { activate(); focusEl(el); }
        }, 60);
      } else if ((active || isTv()) && opener?.isConnected) {
        focusEl(opener);
      }
    }).observe(modal, { attributes: true, attributeFilter: ["open"] });
  }
  // Troca de guia: foco vai pro conteudo da guia nova (canal atual,
  // 1a capa, 1o banner de jogo), sem precisar de mouse.
  addEventListener("hashchange", () => {
    if (!active && !isTv()) return;
    activate();
    // OK numa guia do topo: foco entra no conteudo da guia nova.
    const intoContent = () => {
      const cur = document.activeElement;
      const inNav = cur?.closest?.(".top-nav,.mobile-nav,#main-nav");
      if (inNav || !cur || cur === document.body) {
        const el = preferred();
        if (el && el !== cur) { focusEl(el); return; }
      }
      ensureFocus();
    };
    setTimeout(intoContent, 150);
    setTimeout(intoContent, 700);
  });
  // TV: ja abre com foco visivel. O modo chega async da ponte
  // nativa (MaxFlixDeviceMode), entao confere por alguns segundos.
  let tries = 0;
  const boot = setInterval(() => {
    tries++;
    if (isTv()) {
      activate();
      if (document.activeElement === document.body) ensureFocus();
    }
    if (tries > 24) clearInterval(boot);
  }, 500);
  // Re-render (perfil/catalogo chegando) troca o DOM e o foco cai
  // no body: devolve o foco pro conteudo sem precisar de toque.
  let refocusTimer = null;
  new MutationObserver(() => {
    if (!active || document.activeElement !== document.body) return;
    clearTimeout(refocusTimer);
    refocusTimer = setTimeout(() => {
      if (active && document.activeElement === document.body)
        ensureFocus();
    }, 200);
  }).observe(document.documentElement,
    { childList: true, subtree: true });
  window.MaxFlixRemoteOk = ok;
  window.MaxFlixRemoteBack = back;
  window.MaxFlixRemoteMenu = menu;
  window.MaxFlixRemoteSearch = search;
  return { move, ok, back, menu, search, ensureFocus,
    get active() { return active; } };
})();

/* ---------- roteador SPA ---------- */
const ROUTES = ["inicio","area-cliente","tv","canais","filmes","series","animes","download","favoritos","jogos","configuracoes","filme","serie","plataformas","plataforma","videos","assistir","planos","como-funciona",
  "aplicativos","baixados","duvidas","suporte","revendedores","revendedor","cliente","checkout","teste","adulto","termos","privacidade","cancelamento"];
function route() {
  const h = location.hash.replace(/^#\/?/, "").split("?")[0];
  // Site (navegador) e desktop Windows: abre no Inicio, com menu
  // pra TV/Filmes/Series (dono 01/01 23:02/23:03).
  // APK (ponte nativa): sem tela inicial, abre direto na TV --
  // mesmo se o hash vier #/inicio.
  // Download de aplicativo so no site (pedido 31/12 01:49): dentro
  // do desktop/APK a guia some e a rota cai na TV.
  if (nativeWindows())
    return (ROUTES.includes(h) && !["download","aplicativos"].includes(h)) ? h : "inicio";
  if (nativePlayer()) return (ROUTES.includes(h) && !["inicio","download","aplicativos"].includes(h)) ? h : "tv";
  return ROUTES.includes(h) ? h : "inicio";
}
function routeParams() {
  const q = location.hash.split("?")[1] || "";
  return new URLSearchParams(q);
}
let deferredInstall = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredInstall = e;
  const b = $("#install-btn"); if (b) b.hidden = false; });
async function render() {
  stopDemo(); stopTrial(); clearInterval(homeHeroTimer); homeHeroTimer = null;
  const r = route(), app = $("#app");
  document.body.dataset.route = r;
  if (kidsActive() && ["jogos", "adulto"].includes(r)) {
    location.hash = "#/tv"; return; }
  if (!ADULT_ROUTES.includes(r) &&
      !(r === "assistir" && routeParams().get("adulto") === "1") && adultToken)
    lockAdult(true);
  const activeRoute = { canais: "tv", aplicativos: "download", cliente: "configuracoes" }[r] || r;
  document.querySelectorAll("[data-route]").forEach(a =>
    a.classList.toggle("active", a.dataset.route === activeRoute));
  window.scrollTo({ top: 0 }); app.scrollTop = 0; // v116: rolagem e dentro do #app
  if (r === "inicio") { app.innerHTML = pageInicio();
    document.querySelectorAll("[data-trial]").forEach(b => b.onclick = openTrialSignup);
    const homeApk = $("#home-apk-btn");
    if (homeApk) homeApk.onclick = () => downloadApk(homeApk);
    bindPlans(); bindCatalog(); mountTitleSearch(); mountHome();
  } else if (r === "area-cliente") {
    // Aba removida a pedido do dono (31/12 15:22, "tá atrapalhando"):
    // link antigo cai na TV; canais seguem no banco, fora da grade.
    location.hash = "#/tv"; return;
  } else if (r === "tv" || r === "canais" || r === "favoritos") {
    if (r === "favoritos") pendingTvGuide = "Favoritos";
    app.innerHTML = catalogSection("Canais"); mountCatalog("Canais"); }
  else if (r === "jogos") { app.innerHTML = pageJogos(); mountJogos(); }
  else if (r === "baixados") { app.innerHTML = pageBaixados(); mountBaixados(); }
  else if (r === "filmes") { app.innerHTML = showcaseSection("Filmes"); mountShowcase("Filmes"); }
  else if (r === "series") { app.innerHTML = showcaseSection("Séries"); mountShowcase("Séries"); }
  else if (r === "animes") { app.innerHTML = showcaseSection("Animes"); mountShowcase("Animes"); }
  else if (r === "plataformas") app.innerHTML = pagePlataformas();
  else if (r === "plataforma") { app.innerHTML = pagePlataforma(routeParams().get("id")); mountPlataforma(routeParams().get("id")); }
  else if (r === "filme" || r === "serie") {
    // Clique no card responde na hora (esqueleto), ficha entra atras;
    // antes a tela ficava parada na guia enquanto buscava e parecia
    // que o card nao abria (dono 31/12 21:42).
    const type = r === "filme" ? "movie" : "tv", id = routeParams().get("id");
    app.innerHTML = `<section class="page wrap section" aria-busy="true" aria-label="Abrindo ficha">
      <div class="mf-skel-detail"><div class="skeleton mf-skel-poster"></div>
      <div class="mf-skel-lines"><div class="skeleton mf-skel-line w60"></div>
      <div class="skeleton mf-skel-line"></div><div class="skeleton mf-skel-line w80"></div>
      <div class="skeleton mf-skel-line w40"></div>
      <p class="muted">Abrindo ficha… capa, sinopse e fontes a caminho.</p></div></div></section>`;
    const html = await pageShowcaseDetail(type, id);
    if (route() !== r || routeParams().get("id") !== id) return;
    app.innerHTML = html; mountShowcaseDetail(); }
  else if (r === "planos") { app.innerHTML = pagePlanos(); bindPlans(); }
  else if (r === "como-funciona") app.innerHTML = pageComo();
  else if (r === "aplicativos" || r === "download") { app.innerHTML = pageApps();
    const apk = $("#apk-btn"); if (apk) apk.onclick = () => downloadApk(apk);
    const apkTv = $("#apk-btn-tv"); if (apkTv) apkTv.onclick = () => downloadApk(apkTv);
    const win = $("#win-btn"); if (win) win.onclick = () => downloadWin(win);
    const homeWin = $("#home-win-btn"); if (homeWin) homeWin.onclick = () => downloadWin(homeWin);
    const ext = $("#ext-btn"); if (ext) ext.onclick = () => downloadExtension(ext);
    pingExtension(); // detecta na hora, sem recarregar a pagina
    document.addEventListener("maxflix-extension", () => {
      const box = $("#ext-status");
      if (box) box.innerHTML = `<p><b>✅ Extensão ativa neste navegador (v${esc(extensionPlayer())}).</b> O site já usa ela sozinho: canais, filmes e séries buscam direto do seu computador, igual ao APK — sem apertar nada.</p>`;
    }, { once: true });
    const b = $("#install-btn");
    if (b && deferredInstall) { b.hidden = false;
      b.onclick = async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; }; } }
  else if (r === "duvidas") app.innerHTML = pageDuvidas();
  else if (r === "termos" || r === "privacidade" || r === "cancelamento") app.innerHTML = pageLegal(r);
  else if (r === "suporte") { app.innerHTML = pageSuporte(); mountSuporte(); }
  else if (r === "revendedores") { app.innerHTML = pageRevendedores();
    $("#btn-reseller-page").onclick = openReseller; }
  else if (r === "revendedor") { app.innerHTML = pageRevendedor(); mountRevendedor(); }
  else if (r === "checkout") { app.innerHTML = pageCheckout(routeParams()); mountCheckout(routeParams()); }
  else if (r === "cliente" || r === "configuracoes") { app.innerHTML = `<section class="page wrap section" aria-busy="true"><div class="skeleton mf-skel-line w60"></div><div class="skeleton" style="margin-top:14px"></div><p class="muted">Carregando sua conta…</p></section>`; app.innerHTML = await pageCliente(); mountCliente(); }
  else if (r === "teste") { app.innerHTML = pageTrial(); mountTrial(); }
  else if (r === "adulto") { app.innerHTML = pageAdulto(); mountAdulto(); }
  else if (r === "videos") { app.innerHTML = pageVideos(); mountVideos(); }
  else if (r === "assistir") { app.innerHTML = pageAssistir(); mountAssistir(); }
}
addEventListener("hashchange", render);
// Aba do topo nao clicavel no desktop (dono 31/12 14:43, Jogos):
// clique em qualquer guia navega direto, sem depender so do hash.
document.querySelectorAll("[data-route]").forEach((a) => {
  a.addEventListener("click", (ev) => {
    const dest = "#/" + a.dataset.route;
    ev.preventDefault();
    if (location.hash === dest) render();
    else location.hash = dest;
  });
});

/* ---------- init ---------- */
const refParam = new URLSearchParams(location.search).get("ref");
if (refParam && /^[a-z0-9-]{3,30}$/i.test(refParam))
  safeSetLocal("maxflix_ref", refParam.toLowerCase());
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloadedForUpdate = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloadedForUpdate) return;
    reloadedForUpdate = true;
    location.reload();
  });
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" })
    .then((reg) => reg.update()).catch(() => {});
}
document.querySelectorAll("[data-open]").forEach(b => b.onclick = async () => {
  await loadMe().catch(() => {});
  if (isAdmin()) { location.hash = "#/cliente";
    setTimeout(() => $("#admin-panel")?.scrollIntoView({ behavior: "smooth" }), 350); }
  else openAccount("login");
});
$(".close").onclick = () => $("#modal").close();
$("#top-search")?.addEventListener("submit", (e) => { e.preventDefault();
  const q = $("#top-search-input").value.trim(); if (!q) return;
  pendingSearch = q;
  const dest = ["canais", "series", "animes"].includes(route()) ? route() : "filmes";
  if (route() === dest) render(); else location.hash = "#/" + dest; });
$("#year").textContent = new Date().getFullYear();
if (!location.hash) history.replaceState(null, "",
  nativePlayer() && !nativeWindows() ? "#/tv" : "#/inicio");
render();
loadRefPrices();
ensureMe().then(() => { if (!["inicio","cliente","configuracoes","revendedor","checkout","area-cliente","tv","canais","favoritos","jogos","baixados","download","filmes","series","animes","filme","serie","plataformas","plataforma","adulto","videos","assistir"].includes(route())) return;
  // Re-render inicial não apaga o que ele já digitou na busca enquanto o
  // perfil carregava: o texto volta pelo pendingSearch da guia nova.
  const typed = ($("#show-search")?.value || $("#cat-search")?.value || "").trim();
  if (typed) pendingSearch = typed;
  render(); }).catch(() => {});
loadPlans();
loadDemoConfig();

/* ===== v223: 9 regras pro app parecer rapido (reel 01/01) =====
   1 Postel: aceita qualquer formato e normaliza. 3 validacao na
   hora, ao sair do campo. 6 otimista: favorito responde na tela
   na hora. 7 todo toque responde em ~0,1s (pressed imediato). */
function mfFieldMsg(input, msg, ok) {
  let el = input.parentElement?.querySelector(":scope > .field-msg");
  if (!el) { el = document.createElement("small"); el.className = "field-msg";
    input.insertAdjacentElement("afterend", el); }
  el.textContent = msg || ""; el.classList.toggle("ok", !!ok);
  input.setAttribute("aria-invalid", msg && !ok ? "true" : "false");
}
function mfCpfOk(d) {
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  for (const n of [9, 10]) { let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(d[i]) * (n + 1 - i);
    if ((sum * 10) % 11 % 10 !== Number(d[n])) return false; }
  return true;
}
document.addEventListener("focusout", (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement)) return;
  const v = input.value.trim();
  if (!v) { mfFieldMsg(input, ""); return; }
  if (input.type === "email" || input.name === "email") {
    const email = v.toLowerCase().replace(/\s+/g, "");
    input.value = email;
    if (!email.includes("@")) mfFieldMsg(input, "Faltou o @ no e-mail.");
    else if (!/\.[a-z]{2,}$/.test(email.split("@")[1] || ""))
      mfFieldMsg(input, "Faltou o .com no e-mail.");
    else mfFieldMsg(input, "E-mail ok ✓", true);
  } else if (input.id === "cardholder-doc" || /cpf/i.test(input.name || "")) {
    const d = v.replace(/\D/g, "").slice(0, 11);
    input.value = d.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/,
      (m, a, b, c, e2) => [a, b, c].join(".") + (e2 ? "-" + e2 : ""));
    mfFieldMsg(input, d.length < 11 ? `CPF incompleto: ${d.length} de 11 dígitos.`
      : mfCpfOk(d) ? "CPF ok ✓" : "Confira o CPF: dígito verificador não bate.",
      d.length === 11 && mfCpfOk(d));
  } else if (input.type === "tel" || /phone|telefone|whatsapp/i.test(input.name || "")) {
    let d = v.replace(/\D/g, "");
    if (d.startsWith("55") && d.length > 11) d = d.slice(2);
    input.value = d.length >= 10
      ? `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}` : v;
    mfFieldMsg(input, d.length >= 10 ? "Telefone ok ✓" : "Telefone incompleto: inclua o DDD.",
      d.length >= 10);
  } else if (input.type === "password") {
    mfFieldMsg(input, v.length >= 10 ? "Senha ok ✓"
      : `Senha curta: faltam ${10 - v.length} caracteres.`, v.length >= 10);
  } else if (input.name === "code") {
    input.value = v.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
    mfFieldMsg(input, input.value.length >= 3 ? "Código ok ✓" : "Código com pelo menos 3 letras.",
      input.value.length >= 3);
  } else if (input.name === "name" || input.id === "cardholder-name") {
    input.value = v.replace(/\s+/g, " ");
    mfFieldMsg(input, input.value.length >= 2 ? "" : "Digite o nome completo.",
      input.value.length >= 2);
  }
}, true);
/* 7: resposta visual imediata em todo toque/clique */
document.addEventListener("pointerdown", (e) => {
  const el = e.target.closest?.("button, a, .plan, [role=button], summary");
  if (!el || el.disabled) return;
  el.classList.add("mf-pressed");
  setTimeout(() => el.classList.remove("mf-pressed"), 180);
  /* 6 otimista: favorito muda na hora, servidor confirma atras */
  if (el.matches?.("[data-title-fav], #tv-fav, .tv-fav-btn, [data-fav]"))
    el.classList.add("mf-pop");
}, true);
