import { createClient } from "jsr:@supabase/supabase-js@2";
import { isMpd, isPlaylist, isPrivateStreamHost, proxyServiceKey, rewriteMpd, rewritePlaylist, signSegment, templateMatches, validAddonProxyToken, validProxyToken, validSegment } from "../_shared/stream-proxy.ts";

// Proxy HTTPS das transmissões HTTP importadas (Verify JWT OFF: quem chama é
// a tag <video>/hls.js, que não manda JWT; a proteção é o token HMAC que
// entregar-material só emite para quem tem acesso ao canal).
// ?id=<material>&exp&sig            -> playlist/stream do canal
// ?id=<material>&exp&sig&u=<url>    -> segmento/variante (mesmo host só)
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, range",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Expose-Headers": "content-length, content-range, accept-ranges",
};

// URL do canal em memória do isolate (5 min): segmento não espera
// consulta ao banco a cada pedaço do vídeo.
const materialCache = new Map<string, { url: string; exp: number }>();

// Cookie do fornecedor por sessao de entrega (id+exp+host): provedor
// que poe cookie na playlist e exige o mesmo cookie no fragmento
// tocava no APK (jar do player) e morria no PC, porque o proxy
// descartava o Set-Cookie entre uma requisicao e outra.
const cookieJar = new Map<string, { cookie: string; exp: number }>();
function jarStore(key: string, res: Response) {
  try {
    const raw = (res.headers as Headers & {
      getSetCookie?: () => string[] }).getSetCookie?.()
      ?? [res.headers.get("set-cookie") ?? ""];
    const pairs = new Map<string, string>();
    for (const part of (cookieJar.get(key)?.cookie ?? "").split("; ")) {
      const i = part.indexOf("=");
      if (i > 0) pairs.set(part.slice(0, i), part.slice(i + 1));
    }
    for (const line of raw) {
      const first = String(line).split(";")[0].trim();
      const i = first.indexOf("=");
      if (i > 0) pairs.set(first.slice(0, i), first.slice(i + 1));
    }
    if (pairs.size) cookieJar.set(key, {
      cookie: [...pairs].map(([k, v]) => k + "=" + v).join("; "),
      exp: Date.now() + 600000 });
  } catch { /* cookie e otimizacao, nunca trava o play */ }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "HEAD")
    return new Response("method", { status: 405, headers: cors });
  const q = new URL(req.url).searchParams;
  const id = q.get("id") ?? "", exp = q.get("exp") ?? "",
    sig = q.get("sig") ?? "", u = q.get("u") ?? "",
    usig = q.get("usig") ?? "", tpl = q.get("t") ?? "",
    refererParam = q.get("r") ?? "", uaParam = q.get("a") ?? "";
  // id=addon: filme/serie de addon autorizado (rota reserva do PC).
  // Token amarra URL+Referer+UA; segmento da playlist/manifesto
  // reescrito vem com usig proprio (ou padrao $Number$ assinado).
  const isAddon = id === "addon";
  const expOk = /^\d+$/.test(exp) && Number(exp) >= Date.now() / 1000;
  const segmentOk = !!usig && expOk && (tpl
    ? await validSegment(proxyServiceKey(), id, exp, tpl, usig) &&
      templateMatches(tpl, u)
    : await validSegment(proxyServiceKey(), id, exp, u, usig));
  const tokenOk = isAddon
    ? segmentOk || await validAddonProxyToken(exp, sig, u,
        refererParam, uaParam)
    : await validProxyToken(id, exp, sig);
  if (!tokenOk)
    return new Response("token inválido ou expirado",
      { status: 403, headers: cors });
  const cached = materialCache.get(id);
  let mat = isAddon ? { url: u, exp: Date.now() + 300000 }
    : cached && cached.exp > Date.now() ? cached : null;
  if (!mat) {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, proxyServiceKey(),
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { data } = await admin.from("materials")
      .select("url").eq("id", id).eq("enabled", true).maybeSingle();
    if (data?.url) {
      mat = { url: data.url, exp: Date.now() + 300000 };
      materialCache.set(id, mat);
    }
  }
  if (!mat?.url)
    return new Response("canal não encontrado", { status: 404, headers: cors });
  let target: URL;
  try { target = new URL(u || mat.url); } catch {
    return new Response("url inválida", { status: 400, headers: cors });
  }
  const channelHost = new URL(mat.url).host;
  if (isAddon && isPrivateStreamHost(target.hostname))
    return new Response("host não permitido", { status: 403, headers: cors });
  // Segmento de outro host (CDN) só com a assinatura que o próprio proxy
  // pôs ao reescrever a playlist; sem ela, só o host do canal.
  const signed = u
    ? await validSegment(proxyServiceKey(), id, exp, u, usig) : false;
  if ((target.host !== channelHost && !signed) || target.username ||
      target.password ||
      (target.protocol !== "http:" && target.protocol !== "https:"))
    return new Response("host não permitido", { status: 403, headers: cors });

  // Fornecedor IPTV costuma barrar User-Agent de robo/datacenter:
  // pede como navegador, com Referer da propria origem do canal.
  const browserUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const playerUA = "VLC/3.0.20 LibVLC/3.0.20";
  const range = req.headers.get("range");
  const fetchOnce = async (url: string, ua: string,
      refererMode: string) => {
    const headers: Record<string, string> = {
      "User-Agent": ua,
      "Accept": "*/*",
      "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
    };
    // Referer da fonte (proxyHeaders do addon) quando veio assinado:
    // e o que destrava hotlink que no APK toca e no navegador nao.
    if (refererMode === "origin") {
      try { headers.Referer = new URL(url).origin + "/"; } catch { /* */ }
    } else if (refererMode) headers.Referer = refererMode;
    if (range) headers.Range = range;
    let jarKey = "";
    try {
      jarKey = id + "." + exp + "." + new URL(url).host;
      const jar = cookieJar.get(jarKey);
      if (jar && jar.exp > Date.now()) headers.Cookie = jar.cookie;
    } catch { /* sem jar */ }
    // O prazo vale so ate os cabecalhos: AbortSignal.timeout matava o
    // corpo no meio (stream .ts ao vivo morria com 8s de transmissao).
    const ctrl = new AbortController();
    // Cliente desistiu/trocou de canal: mata o upstream junto. Sem
    // isso o proxy segurava a UNICA conexao do provedor aberta e a
    // proxima rota/fonte (e o History no PC) era barrada como
    // segunda conexao, mesmo com o canal tocando no celular.
    try {
      if (req.signal.aborted) ctrl.abort();
      else req.signal.addEventListener("abort", () => ctrl.abort(),
        { once: true });
    } catch { /* signal opcional */ }
    // TV rapido (30/12 22:45): playlist do fornecedor tem 6s p/
    // responder (no APK direto e <2s); 12s x 2 UAs segurava o play
    // do PC "conferindo" ate declarar indisponivel.
    const timer = setTimeout(() => ctrl.abort(), u ? 20000 : 6000);
    try {
      const r = await fetch(url, { headers, redirect: "follow",
        signal: ctrl.signal });
      clearTimeout(timer);
      if (jarKey) jarStore(jarKey, r);
      return r;
    } catch { clearTimeout(timer); return null; }
  };
  const fetchUp = async (url: string) => {
    // Variantes em bloqueio rapido (401/403/429): o APK manda UA de
    // player e nenhum Referer; o proxy mandava UA de navegador +
    // Referer da origem, combinacao que hotlink de provedor barra.
    // Com Referer/UA assinados do addon, eles mandam (so troca o UA).
    const variants = (uaParam || refererParam)
      ? [{ ua: uaParam || browserUA, ref: refererParam || "origin" },
         { ua: browserUA, ref: refererParam || "origin" }]
      : [{ ua: browserUA, ref: "origin" },
         { ua: playerUA, ref: "" },
         { ua: browserUA, ref: "" }];
    let r = await fetchOnce(url, variants[0].ua, variants[0].ref);
    for (let i = 1; i < variants.length; i++) {
      if (!r || ![401, 403, 429].includes(r.status)) break;
      const retry = await fetchOnce(url, variants[i].ua, variants[i].ref);
      if (retry && (retry.ok || retry.status < r.status)) {
        try { await r?.body?.cancel(); } catch { /* descarta */ }
        r = retry;
      } else {
        try { await retry?.body?.cancel(); } catch { /* descarta */ }
      }
    }
    return r;
  };
  // Corpo da playlist com prazo: cabecalho rapido e corpo travado
  // segurava o manifesto alem do timeout do player no PC.
  const readText = async (res: Response) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([res.text(), new Promise<string>(
        (_, reject) => { timer = setTimeout(
          () => reject(new Error("playlist_timeout")), 8000); })]);
    } catch { return ""; } finally { clearTimeout(timer); }
  };

  // Canal .ts (Xtream): pede a variante .m3u8 ANTES de abrir o .ts.
  // Abrir o .ts primeiro segurava a unica conexao que o provedor
  // aceita (stream ao vivo nao termina) e o pedido .m3u8 em seguida
  // era barrado -- no PC dava "indisponivel", no APK (direto, uma
  // conexao) tocava. So se a variante nao existir abre o .ts.
  let upstream = null;
  let prefetchedPlaylist = null;
  if (!u && /\.ts($|\?)/i.test(target.href)) {
    const m3u8 = target.href.replace(/\.ts($|\?)/i, ".m3u8$1");
    const alt = await fetchUp(m3u8);
    if (alt?.ok && isPlaylist(m3u8, alt.headers.get("content-type") ?? "")) {
      const txt = await readText(alt);
      if (txt.includes("#EXTM3U")) {
        upstream = alt; target = new URL(m3u8); prefetchedPlaylist = txt;
      }
    } else {
      try { await alt?.body?.cancel(); } catch { /* libera antes do .ts */ }
    }
  }
  if (!upstream) upstream = await fetchUp(target.href);
  if (!upstream)
    return new Response("fornecedor fora do ar",
      { status: 502, headers: cors });
  const type = upstream.headers.get("content-type") ?? "";
  if (upstream.ok && isPlaylist(target.href, type)) {
    const text = prefetchedPlaylist ?? await readText(upstream);
    if (text.includes("#EXTM3U")) {
      const self = new URL(req.url);
      const makeUrl = async (absolute: string) => {
        const p = new URLSearchParams({ id, exp, sig, u: absolute,
          usig: await signSegment(proxyServiceKey(), id, exp, absolute) });
        if (refererParam) p.set("r", refererParam);
        if (uaParam) p.set("a", uaParam);
        return self.origin + self.pathname + "?" + p.toString();
      };
      // Base = URL final após redirect do fornecedor (CDN), senão os
      // segmentos relativos resolvem para o host/caminho errado.
      const base = upstream.url || target.href;
      return new Response(await rewritePlaylist(text, base, makeUrl), {
        headers: { ...cors,
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "no-store" },
      });
    }
    // Playlist esperada mas veio pagina de bloqueio/erro: 502 honesto
    // para o player cair para a outra rota/fonte na hora, em vez de
    // tentar tocar HTML como se fosse transmissao.
    return new Response("fornecedor nao entregou a playlist",
      { status: 502, headers: cors });
  }
  if (upstream.ok && isMpd(target.href, type)) {
    const text = await readText(upstream);
    if (text.includes("<MPD")) {
      const self = new URL(req.url);
      const base = upstream.url || target.href;
      const makeUrl = async (absolute: string) => {
        const hasTpl = /\$[^$]+\$/.test(absolute);
        const p = new URLSearchParams({ id, exp, sig, u: absolute,
          usig: await signSegment(proxyServiceKey(), id, exp, absolute) });
        if (hasTpl) p.set("t", absolute);
        if (refererParam) p.set("r", refererParam);
        if (uaParam) p.set("a", uaParam);
        // $ preservado p/ o Shaka substituir $Number$ etc. na URL.
        return (self.origin + self.pathname + "?" + p.toString())
          .replace(/%24/g, "$");
      };
      return new Response(await rewriteMpd(text, base, makeUrl), {
        headers: { ...cors, "Content-Type": "application/dash+xml",
          "Cache-Control": "no-store" },
      });
    }
    return new Response("fornecedor nao entregou o manifesto",
      { status: 502, headers: cors });
  }
  const out = new Headers(cors);
  for (const h of ["content-type", "content-length", "content-range",
    "accept-ranges"])
    if (upstream.headers.get(h)) out.set(h, upstream.headers.get(h)!);
  if (!out.has("content-type"))
    out.set("content-type", /\.mp4($|\?)/i.test(target.href) ? "video/mp4"
      : /\.webm($|\?)/i.test(target.href) ? "video/webm" : "video/mp2t");
  out.set("Cache-Control", "private, max-age=60");
  return new Response(req.method === "HEAD" ? null : upstream.body,
    { status: upstream.status, headers: out });
});
