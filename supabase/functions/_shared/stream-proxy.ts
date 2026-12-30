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
export const proxyServiceKey = () =>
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
export async function signedProxyUrl(materialId: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  const sig = await hmacHex(proxyServiceKey(), materialId + "." + exp);
  const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  return base + "/functions/v1/stream-proxy?id=" +
    encodeURIComponent(materialId) + "&exp=" + exp + "&sig=" + sig;
}
export async function validProxyToken(id: string, exp: string,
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
export const signSegment = (secret: string, id: string, exp: string,
  u: string) => hmacHex(secret, id + "." + exp + "." + u);
export async function validSegment(secret: string, id: string, exp: string,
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
export async function rewritePlaylist(text: string, upstream: string,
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
export const isPlaylist = (url: string, contentType: string) =>
  /\.m3u8($|\?)/i.test(url) ||
  /mpegurl|vnd\.apple/i.test(contentType);
