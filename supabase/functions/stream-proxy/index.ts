import { createClient } from "jsr:@supabase/supabase-js@2";
import { isPlaylist, proxyServiceKey, rewritePlaylist, signSegment, validProxyToken, validSegment } from "../_shared/stream-proxy.ts";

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "HEAD")
    return new Response("method", { status: 405, headers: cors });
  const q = new URL(req.url).searchParams;
  const id = q.get("id") ?? "", exp = q.get("exp") ?? "",
    sig = q.get("sig") ?? "", u = q.get("u") ?? "",
    usig = q.get("usig") ?? "";
  if (!(await validProxyToken(id, exp, sig)))
    return new Response("token inválido ou expirado",
      { status: 403, headers: cors });
  const cached = materialCache.get(id);
  let mat = cached && cached.exp > Date.now() ? cached : null;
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
  // Segmento de outro host (CDN) só com a assinatura que o próprio proxy
  // pôs ao reescrever a playlist; sem ela, só o host do canal.
  const signed = u
    ? await validSegment(proxyServiceKey(), id, exp, u, usig) : false;
  if ((target.host !== channelHost && !signed) || target.username ||
      target.password ||
      (target.protocol !== "http:" && target.protocol !== "https:"))
    return new Response("host não permitido", { status: 403, headers: cors });

  const headers: Record<string, string> = {
    "User-Agent": "Mozilla/5.0 (compatible; MaxFlixTV/1.0)",
  };
  const range = req.headers.get("range");
  if (range) headers.Range = range;
  const fetchUp = (url: string) =>
    fetch(url, { headers, redirect: "follow",
      signal: AbortSignal.timeout(u ? 30000 : 8000) }).catch(() => null);

  let upstream = await fetchUp(target.href);
  // Canal .ts (Xtream): tenta a variante .m3u8 do mesmo servidor, que o
  // hls.js toca; se não existir, entrega o .ts original mesmo.
  if (!u && /\.ts($|\?)/i.test(target.href) &&
      (!upstream?.ok || !isPlaylist(target.href,
        upstream.headers.get("content-type") ?? ""))) {
    const m3u8 = target.href.replace(/\.ts($|\?)/i, ".m3u8$1");
    const alt = await fetchUp(m3u8);
    if (alt?.ok) { upstream = alt; target = new URL(m3u8); }
  }
  if (!upstream)
    return new Response("fornecedor fora do ar",
      { status: 502, headers: cors });
  const type = upstream.headers.get("content-type") ?? "";
  if (upstream.ok && isPlaylist(target.href, type)) {
    const text = await upstream.text();
    if (text.includes("#EXTM3U")) {
      const self = new URL(req.url);
      const makeUrl = async (absolute: string) => {
        const p = new URLSearchParams({ id, exp, sig, u: absolute,
          usig: await signSegment(proxyServiceKey(), id, exp, absolute) });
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
    return new Response(text, { status: upstream.status,
      headers: { ...cors, "Content-Type": type || "text/plain" } });
  }
  const out = new Headers(cors);
  for (const h of ["content-type", "content-length", "content-range",
    "accept-ranges"])
    if (upstream.headers.get(h)) out.set(h, upstream.headers.get(h)!);
  if (!out.has("content-type")) out.set("content-type", "video/mp2t");
  out.set("Cache-Control", "private, max-age=60");
  return new Response(req.method === "HEAD" ? null : upstream.body,
    { status: upstream.status, headers: out });
});
