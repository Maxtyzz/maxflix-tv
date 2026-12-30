// MAXFLIX TV — Edge Function `stream-proxy` em arquivo único auto-contido.
// Gerado de supabase/functions/stream-proxy/index.ts + _shared embutido (sem imports relativos).
// Não editar à mão: regenerar a partir das fontes. Verify JWT OFF (token HMAC).

import { createClient } from "jsr:@supabase/supabase-js@2";

// ---- embutido: _shared/stream-proxy.ts ----
// Proxy HTTPS para transmissões HTTP (listas IPTV são quase todas HTTP e o
// navegador bloqueia mixed content em site HTTPS). A URL real nunca vai ao
// cliente: entregar-material devolve URL do proxy assinada (HMAC, expira) e
// stream-proxy busca no fornecedor e reescreve a playlist HLS para os
// segmentos também passarem pelo proxy. Segmento só é aceito do MESMO host
// do canal (sem proxy aberto/SSRF para terceiros).
function proxyEnvKey(legacy: string, jsonName: string): string {
  const direct = Deno.env.get(legacy);
  if (direct) return direct;
  try {
    const dict = JSON.parse(Deno.env.get(jsonName) ?? "{}");
    return String(dict.default ?? Object.values(dict)[0] ?? "");
  } catch { return ""; }
}
const proxyServiceKey = () =>
  proxyEnvKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");

async function hmacHex(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw",
    new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key,
    new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Token vale 6h (sessão de TV longa); amarrado ao material, não ao usuário.
async function signedProxyUrl(materialId: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  const sig = await hmacHex(proxyServiceKey(), materialId + "." + exp);
  const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  return base + "/functions/v1/stream-proxy?id=" +
    encodeURIComponent(materialId) + "&exp=" + exp + "&sig=" + sig;
}
async function validProxyToken(id: string, exp: string,
  sig: string): Promise<boolean> {
  if (!id || !/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000)
    return false;
  const expected = await hmacHex(proxyServiceKey(), id + "." + exp);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++)
    diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
// Assinatura por segmento: a playlist do fornecedor costuma apontar para
// CDN de outro host; em vez de liberar host qualquer (proxy aberto), cada
// URL reescrita sai assinada (HMAC de id.exp.url) e o proxy só busca URL
// que ele mesmo assinou — ou do mesmo host do canal (compatibilidade).
const signSegment = (secret: string, id: string, exp: string,
  u: string) => hmacHex(secret, id + "." + exp + "." + u);
async function validSegment(secret: string, id: string, exp: string,
  u: string, usig: string): Promise<boolean> {
  if (!usig) return false;
  const expected = await signSegment(secret, id, exp, u);
  if (expected.length !== usig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++)
    diff |= expected.charCodeAt(i) ^ usig.charCodeAt(i);
  return diff === 0;
}
// Reescreve playlist HLS: toda URI (segmento, variante, chave, mapa) vira
// URL do proxy assinada; makeUrl recebe a URL absoluta do fornecedor.
async function rewritePlaylist(text: string, upstream: string,
  makeUrl: (absolute: string) => Promise<string>): Promise<string> {
  const abs = async (v: string) => {
    try { return await makeUrl(new URL(v, upstream).href); }
    catch { return v; }
  };
  const lines = await Promise.all(text.split(/\r?\n/).map(async (line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith("#")) {
      const m = line.match(/URI="([^"]+)"/);
      return m ? line.replace(m[0], `URI="${await abs(m[1])}"`) : line;
    }
    return abs(t);
  }));
  return lines.join("\n");
}
const isPlaylist = (url: string, contentType: string) =>
  /\.m3u8($|\?)/i.test(url) ||
  /mpegurl|vnd\.apple/i.test(contentType);

// ---- stream-proxy/index.ts ----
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
