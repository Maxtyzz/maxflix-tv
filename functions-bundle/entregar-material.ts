// MAXFLIX TV — Edge Function `entregar-material` em arquivo único auto-contido.
// Gerado de supabase/functions/entregar-material/index.ts + _shared embutido (sem imports relativos).
// Não editar à mão: regenerar a partir das fontes. Ver README.md (Verify JWT/secrets).

import { createClient } from "jsr:@supabase/supabase-js@2";

// ---- embutido: _shared/plans.ts ----
// Planos travados no servidor. Nunca confiar em preço vindo do navegador.
// price_cents = preço base (venda direta). Revendedor aprovado define o
// próprio preço de venda por plano (acima da base; reseller_price_cents é
// só o preço sugerido/padrão). Divisão de cada venda pelo link dele:
// 40% revendedor (comissão pendente, repasse Pix último dia do mês) e
// 60% dono. Preço do revendedor vem do banco, nunca do navegador do cliente.
const PLANS: Record<string, { name: string; price_cents: number;
  reseller_price_cents: number; duration_months: number }> = {
  mensal: { name: "Mensal", price_cents: 999, reseller_price_cents: 1899, duration_months: 1 },
  trimestral: { name: "Trimestral", price_cents: 2690, reseller_price_cents: 4999, duration_months: 3 },
  semestral: { name: "Semestral", price_cents: 4990, reseller_price_cents: 8999, duration_months: 6 },
  anual: { name: "Anual", price_cents: 8990, reseller_price_cents: 15999, duration_months: 12 },
};
const RESELLER_PERCENT = 40;
const OWNER_PERCENT = 60;
const MAX_RESELLER_PRICE_CENTS = 99900; // teto anti-abuso: R$ 999,00
// Preço livre do revendedor: inteiro, acima da base do plano, até o teto.
function validResellerPrice(plan: { price_cents: number },
  cents: unknown): boolean {
  const c = Number(cents);
  return Number.isInteger(c) && c > plan.price_cents &&
    c <= MAX_RESELLER_PRICE_CENTS;
}
// Valor cobrado: direto = base; via revendedor = preço que ELE definiu
// (salvo no banco); sem preço próprio válido, usa o sugerido da tabela.
function chargeCents(plan: { price_cents: number; reseller_price_cents: number },
  viaReseller: boolean, customCents?: unknown): number {
  if (!viaReseller) return plan.price_cents;
  return validResellerPrice(plan, customCents)
    ? Number(customCents) : plan.reseller_price_cents;
}
// Divisão 40/60 do valor da venda pelo link do revendedor.
function splitResellerSale(amountCents: number):
  { commission_cents: number; owner_cents: number } {
  const commission_cents = Math.round(amountCents * RESELLER_PERCENT / 100);
  return { commission_cents, owner_cents: amountCents - commission_cents };
}
// Lucro do revendedor por venda (repasse): 40% do preço de venda dele.
function resellerProfitCents(plan: { price_cents: number;
  reseller_price_cents: number }, customCents?: unknown): number {
  return splitResellerSale(chargeCents(plan, true, customCents)).commission_cents;
}
const cors = {
  "Access-Control-Allow-Origin": (((globalThis as any).Deno?.env.get("PUBLIC_URL") ?? "*").replace(/\/$/,"").replace(/(https?:\/\/[^/]+).*/,"$1")),
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
function addMonths(date: Date, months: number): Date {
  const d = new Date(date); const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last)); return d;
}

// ---- embutido: _shared/catalog.ts ----
// Parser de catálogo autorizado .m3u/.m3u8/.json (fornecedor licenciado):
// só stream HTTP/HTTPS sem credencial na URL (HTTP toca via proxy), teto de 10000 itens, categoria
// automática, tipo (canal/filme/série), tvg-id para EPG e logo.
type Entry = {
  name: string; group_name: string; logo_url: string | null; url: string;
  tvg_id: string | null; epg_id: string | null; category: string;
  kind: "channel" | "movie" | "series";
};
function validUrl(v: unknown): URL | null {
  try { const u = new URL(String(v ?? "").trim());
    return u.protocol === "https:" && !u.username && !u.password ? u : null;
  } catch { return null; }
}
const clean = (v: unknown, max: number) =>
  String(v ?? "").replace(/[\r\n\0<>]/g, " ").trim().slice(0, max);
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function autoCategory(name: string, group: string): string {
  const t = norm(group + " " + name);
  if (/infantil|kids|crianca|desenho|cartoon|baby/.test(t)) return "Infantil";
  if (/esporte|sport|futebol|premiere|combate|luta|tenis|nba|f1/.test(t)) return "Esportes";
  if (/document|natureza|historia|ciencia|discovery|animal|national/.test(t)) return "Documentários";
  if (/noticia|news|jornal|24h|ao vivo news/.test(t)) return "Notícias";
  if (/musica|music|clipe|show|sertanejo|rock|pop/.test(t)) return "Música";
  if (/filme|movie|cinema|telecine|hbo|premiere filmes/.test(t)) return "Filmes";
  if (/serie|series|temporada|episodio/.test(t)) return "Séries";
  if (/internacional|international|usa|uk|espanol|latino|portugal/.test(t)) return "Internacional";
  if (/novela|aberta|variedade|entretenimento|geral/.test(t)) return "Entretenimento";
  return clean(group, 80) || "Entretenimento";
}
function autoKind(name: string, group: string, url: string): Entry["kind"] {
  const t = norm(group + " " + name);
  if (/serie|series|temporada/.test(t)) return "series";
  if (/filme|movie|movies|cinema|vod/.test(t) || /\.(mp4|webm|mov|m4v)($|\?)/i.test(url)) return "movie";
  return "channel";
}
function entry(raw: Record<string, unknown>): Entry | null {
  const u = validUrl(raw.url); if (!u) return null;
  const logo = validUrl(raw.logo);
  const name = clean(raw.name, 120) || u.hostname;
  const group = clean(raw.group, 80) || "Geral";
  const tvg = clean(raw.tvg_id, 120) || null;
  return { name, group_name: group, logo_url: logo?.href ?? null, url: u.href,
    tvg_id: tvg, epg_id: clean(raw.epg_id, 120) || tvg,
    category: autoCategory(name, group), kind: autoKind(name, group, u.href) };
}
function parseM3u(text: string): Entry[] {
  const out: Entry[] = []; let pending: Record<string, unknown> | null = null;
  const seen = new Set<string>();
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim(); if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const comma = line.indexOf(",");
      const attr = (n: string) => line.match(new RegExp(n + '="([^"]*)"'))?.[1] ?? "";
      pending = { name: attr("tvg-name") || (comma >= 0 ? line.slice(line.lastIndexOf(",") + 1) : ""),
        group: attr("group-title"), logo: attr("tvg-logo"), tvg_id: attr("tvg-id") };
      continue;
    }
    if (line.startsWith("#")) continue;
    const e = entry({ ...(pending ?? {}), url: line }); pending = null;
    if (e && !seen.has(e.url) && out.length < 10000) { seen.add(e.url); out.push(e); }
  }
  return out;
}
function parseJsonCatalog(text: string): Entry[] {
  let data: unknown; try { data = JSON.parse(text); } catch { return []; }
  const d = data as Record<string, unknown>;
  const list = Array.isArray(data) ? data
    : (d.channels ?? d.items ?? d.videos ?? d.movies ?? d.series ?? d.catalog);
  if (!Array.isArray(list)) return [];
  const out: Entry[] = []; const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const it = item as Record<string, unknown>;
    const e = entry({ name: it.name ?? it.title, group: it.group ?? it.category ?? it.genre,
      logo: it.logo ?? it.image ?? it.poster ?? it.thumbnail,
      tvg_id: it.tvg_id ?? it.tvgId ?? it.epg_id ?? it.id,
      url: it.url ?? it.stream ?? it.link ?? it.src ?? it.file });
    if (e && !seen.has(e.url) && out.length < 10000) { seen.add(e.url); out.push(e); }
  }
  return out;
}
const streamType = (url: string) =>
  /\.m3u8($|\?)/i.test(url) ? "hls" : /\.(mp4|webm|mov|m4v)($|\?)/i.test(url) ? "file" : "stream";

type Classified = Entry & {
  // imported = novo na grade; updated = URL já existia no Supabase e será
  // atualizada via UPSERT (sem duplicar, sem apagar o registro);
  // duplicate = repetida dentro da própria lista (ignorada).
  status: "imported" | "updated" | "duplicate" | "incompatible" | "unavailable" | "pending_authorization";
  reason: string;
};
// URL do banco pode vir sem normalização (espaço, caixa do host, porta
// padrão); comparar sempre pelo href normalizado para o dedupe bater
// com a restrição materials_url_unique.
function normalizeUrl(v: unknown): string {
  const s = String(v ?? "").trim();
  try { return new URL(s).href; } catch { return s; }
}
function classifyRaw(raw: Record<string, unknown>, seenInList: Set<string>,
  rightsConfirmed: boolean, existingUrls: Set<string>): Classified {
  const urlText = String(raw.url ?? "").trim();
  const name = clean(raw.name, 120) || "Sem nome";
  const group = clean(raw.group, 80) || "Geral";
  const logo = validUrl(raw.logo);
  const base: Entry = { name, group_name: group, logo_url: logo?.href ?? null,
    url: urlText, tvg_id: clean(raw.tvg_id, 120) || null,
    epg_id: clean(raw.tvg_id, 120) || null,
    category: autoCategory(name, group), kind: autoKind(name, group, urlText) };
  if (!urlText) return { ...base, status: "incompatible",
    reason: "Sem URL de transmissão no item da lista." };
  let u: URL;
  try { u = new URL(urlText); } catch {
    return { ...base, status: "incompatible", reason: "URL inválida: " + urlText.slice(0, 120) }; }
  if (u.username || u.password) return { ...base, status: "incompatible",
    reason: "URL com usuário/senha embutidos não é aceita; peça ao fornecedor uma URL limpa ou token seguro." };
  // HTTP é aceito: lista IPTV é quase toda HTTP e a entrega passa pelo
  // proxy HTTPS (stream-proxy), então o navegador não bloqueia.
  if (u.protocol !== "https:" && u.protocol !== "http:")
    return { ...base, status: "incompatible",
      reason: "Protocolo incompatível (" + u.protocol + "); só HTTP/HTTPS." };
  if (seenInList.has(u.href)) return { ...base, url: u.href, status: "duplicate",
    reason: "URL duplicada dentro da própria lista; ignorada, mantida só a primeira ocorrência." };
  seenInList.add(u.href);
  const alreadyExists = existingUrls.has(u.href);
  // Importação técnica separada da aprovação de direitos: sem direitos
  // confirmados o canal é CADASTRADO como pendente (desativado, invisível
  // ao cliente) para interface/categorias/EPG/verificação andarem; só
  // publica quando a licença do fornecedor for aprovada. Canal que já
  // estava autorizado nunca é rebaixado por uma importação pendente.
  if (!rightsConfirmed) return { ...base, url: u.href, status: "pending_authorization",
    reason: alreadyExists
      ? "Pendente de autorização: cadastrado/atualizado tecnicamente, invisível ao cliente até aprovar a licença do fornecedor. Se já estava autorizado, segue publicado sem alteração de direitos."
      : "Pendente de autorização: cadastrado tecnicamente (desativado, invisível ao cliente) até aprovar a licença do fornecedor." };
  if (alreadyExists) return { ...base, url: u.href, status: "updated",
    reason: "Já existia na grade: atualizado via UPSERT pela URL (materials_url_unique preservada, sem duplicar nem apagar)." };
  return { ...base, url: u.href, status: "imported",
    reason: "Adicionado: autorização confirmada pelo admin" +
      (u.protocol === "http:" ? " (HTTP via proxy HTTPS da MaxFlix)." : ".") };
}
function parseM3uReport(text: string, rightsConfirmed: boolean,
  existingUrls: Set<string> = new Set()): Classified[] {
  const out: Classified[] = []; let pending: Record<string, unknown> | null = null;
  const seen = new Set<string>();
  const existing = new Set([...existingUrls].map(normalizeUrl));
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim(); if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      if (pending) out.push(classifyRaw({ ...pending, url: "" }, seen, rightsConfirmed, existing));
      const comma = line.indexOf(",");
      const attr = (n: string) => line.match(new RegExp(n + '="([^"]*)"'))?.[1] ?? "";
      pending = { name: attr("tvg-name") || (comma >= 0 ? line.slice(line.lastIndexOf(",") + 1) : ""),
        group: attr("group-title"), logo: attr("tvg-logo"), tvg_id: attr("tvg-id") };
      continue;
    }
    if (line.startsWith("#")) continue;
    out.push(classifyRaw({ ...(pending ?? {}), url: line }, seen, rightsConfirmed, existing));
    pending = null;
    if (out.length >= 10000) break;
  }
  if (pending && out.length < 10000)
    out.push(classifyRaw({ ...pending, url: "" }, seen, rightsConfirmed, existing));
  return out;
}
function parseJsonReport(text: string, rightsConfirmed: boolean,
  existingUrls: Set<string> = new Set()): Classified[] {
  let data: unknown; try { data = JSON.parse(text); } catch { return []; }
  const d = data as Record<string, unknown>;
  const list = Array.isArray(data) ? data
    : (d.channels ?? d.items ?? d.videos ?? d.movies ?? d.series ?? d.catalog);
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const existing = new Set([...existingUrls].map(normalizeUrl));
  return list.slice(0, 10000).map((item) => {
    const it = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return classifyRaw({ name: it.name ?? it.title,
      group: it.group ?? it.category ?? it.genre,
      logo: it.logo ?? it.image ?? it.poster ?? it.thumbnail,
      tvg_id: it.tvg_id ?? it.tvgId ?? it.epg_id ?? it.id,
      url: it.url ?? it.stream ?? it.link ?? it.src ?? it.file }, seen, rightsConfirmed, existing);
  });
}
function summarize(items: Classified[]) {
  const count = (s: string) => items.filter((i) => i.status === s).length;
  const added = count("imported"), updated = count("updated"),
    duplicates = count("duplicate"),
    incompatible = count("incompatible"), unavailable = count("unavailable"),
    pending = count("pending_authorization");
  // imported/excluded mantidos p/ compatibilidade (relatório salvo e telas
  // antigas): imported = publicado na grade; pendente = cadastrado mas
  // invisível ao cliente (não é ignorado); ignored = resto com motivo.
  const imported = added + updated;
  const ignored = items.length - imported - pending;
  return { found: items.length, added, updated, ignored, imported, duplicates,
    incompatible, unavailable, pending_authorization: pending,
    excluded: ignored };
}

// Várias listas importadas AO MESMO TEMPO: junta os relatórios de todas,
// somando os canais. URL repetida entre listas entra uma vez só (fica a
// ocorrência com mais dados: logo/tvg-id). Canal igual com URL diferente
// fica como reserva no banco; na grade a exibição colapsa duplicados pelo
// nome/tvg-id e mostra só o melhor (online > logo > HD), sem dois iguais.
function mergeReports(reports: Classified[][]): Classified[] {
  const out: Classified[] = [];
  const posByUrl = new Map<string, number>();
  const quality = (i: Classified) =>
    (i.logo_url ? 20 : 0) + (i.tvg_id || i.epg_id ? 10 : 0) +
    (/4k|uhd|2160/i.test(i.name) ? 8 : /fhd|1080/i.test(i.name) ? 6
      : /\bhd\b|720/i.test(i.name) ? 4 : 0);
  for (const items of reports) for (const item of items) {
    const trackable = ["imported", "updated", "pending_authorization"]
      .includes(item.status);
    const pos = posByUrl.get(item.url);
    if (pos === undefined) {
      if (trackable) posByUrl.set(item.url, out.length);
      out.push(item); continue;
    }
    const prev = out[pos];
    const dup = (i: Classified): Classified => ({ ...i, status: "duplicate",
      reason: "URL repetida nesta importação; mantida só a melhor ocorrência (logo/tvg-id/qualidade), sem duplicar." });
    if (!trackable && item.status !== "duplicate") { out.push(item); continue; }
    // Repetido dentro da MESMA lista também pode trazer logo/tvg-id/HD
    // melhores que a primeira ocorrência: fica a melhor, a outra segue
    // contada como duplicada/ignorada no relatório.
    if (quality(item) > quality(prev)) {
      out[pos] = { ...item, status: prev.status, reason: prev.reason };
      out.push(dup(prev));
    } else out.push(dup(item));
  }
  return out;
}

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

// Filme/serie de addon autorizado no PC (30/12 22:32: "ele roda no
// cel" e nao no navegador): no APK o ExoPlayer busca direto, sem CORS,
// com Referer/User-Agent da fonte; no navegador a mesma fonte morre
// por CORS/hotlink/mixed content. A rota reserva e este proxy
// assinado: entregar-material so emite p/ admin/assinante ativo e a
// assinatura amarra URL+Referer+UA (nao e proxy aberto). Segmentos da
// playlist reescrita seguem assinados um a um (signSegment).
function isPrivateStreamHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal"))
    return true;
  if (h.includes(":") && (h === "::1" || h.startsWith("fe80:") ||
      h.startsWith("fc") || h.startsWith("fd"))) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127);
}
function validAddonStreamUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if ((u.protocol !== "http:" && u.protocol !== "https:") ||
        u.username || u.password || isPrivateStreamHost(u.hostname))
      return null;
    return u;
  } catch { return null; }
}
const addonTokenMsg = (exp: string, url: string, referer: string,
  ua: string) => "addon." + exp + "." + url + "." + referer + "." + ua;
async function signedAddonProxyUrl(url: string, referer = "",
  userAgent = ""): Promise<string> {
  const exp = String(Math.floor(Date.now() / 1000) + 6 * 3600);
  const sig = await hmacHex(proxyServiceKey(),
    addonTokenMsg(exp, url, referer, userAgent));
  const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  const q = new URLSearchParams({ id: "addon", exp, sig, u: url });
  if (referer) q.set("r", referer);
  if (userAgent) q.set("a", userAgent);
  return base + "/functions/v1/stream-proxy?" + q.toString();
}
async function validAddonProxyToken(exp: string, sig: string,
  url: string, referer: string, userAgent: string): Promise<boolean> {
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000 || !url)
    return false;
  const expected = await hmacHex(proxyServiceKey(),
    addonTokenMsg(exp, url, referer, userAgent));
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

// DASH pelo proxy: manifesto .mpd aponta segmentos relativos (ou de
// CDN sem CORS) -- sem reescrever, o navegador busca no host do proxy
// e morre. Reescreve media/initialization/sourceURL/href p/ o proxy
// assinado; template com $Number$ etc. vai com o $ preservado p/ o
// Shaka substituir, e o servidor confere o segmento contra o padrao
// assinado (templateMatches), nao contra a URL final.
function templateMatches(template: string, url: string): boolean {
  if (!template || !url) return false;
  const rx = new RegExp("^" + template.split(/\$[^$]+\$/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".+") + "$");
  return rx.test(url);
}
async function rewriteMpd(text: string, upstream: string,
  makeUrl: (absolute: string) => Promise<string>): Promise<string> {
  const abs = async (v: string) => {
    try { return await makeUrl(new URL(v, upstream).href); }
    catch { return v; }
  };
  // BaseURL removida: os templates ja saem absolutos via proxy.
  let out = text.replace(/<BaseURL>[^<]*<\/BaseURL>/gi, "");
  const attrs = [...out.matchAll(/\b(media|initialization|sourceURL|href)="([^"]+)"/g)];
  for (const m of attrs) {
    if (/^(data:|urn:)/i.test(m[2])) continue;
    out = out.replace(m[0], `${m[1]}="${await abs(m[2])}"`);
  }
  return out;
}
const isMpd = (url: string, contentType: string) =>
  /\.mpd($|\?)/i.test(url) || /dash\+xml/i.test(contentType);

// ---- entregar-material/index.ts ----
// URL só sai aqui, um item por vez, para quem can_access_material libera:
// admin, canal grátis, permissão individual ou assinatura paga ativa
// com plano compatível (liberação automática após pagamento confirmado).
// Chaves novas do Supabase (sb_publishable_/sb_secret_): projetos novos podem
// não injetar SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY legados; nesse caso
// as chaves vêm em SUPABASE_PUBLISHABLE_KEYS/SUPABASE_SECRET_KEYS (JSON).
function envKey(legacy: string, jsonName: string): string {
  const direct = Deno.env.get(legacy);
  if (direct) return direct;
  try {
    const dict = JSON.parse(Deno.env.get(jsonName) ?? "{}");
    return String(dict.default ?? Object.values(dict)[0] ?? "");
  } catch { return ""; }
}
const anonKey = () => envKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
const serviceKey = () => envKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const jwt = auth.replace(/^Bearer\s+/i, "").trim();
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, anonKey(),
    { global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false } });
  // getUser() sem argumento depende de sessão local (inexistente na Edge
  // Function); o JWT do usuário precisa ir explícito.
  const { data: { user }, error: userError } = await supa.auth.getUser(jwt);
  if (!user) {
    console.error("entregar-material getUser falhou", userError?.code, userError?.message);
    return json({ error: "unauthorized" }, 401);
  }
  const body = await req.json().catch(() => ({}));
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(),
    { auth: { persistSession: false, autoRefreshToken: false } });
  // Filme/serie de addon no PC: rota reserva pelo proxy assinado
  // (CORS/hotlink/HTTP barram no navegador, no APK toca direto).
  // So admin/assinante ativo recebe a URL assinada, igual ao play.
  if (body.addon_url) {
    const target = validAddonStreamUrl(String(body.addon_url));
    if (!target) return json({ error: "invalid_stream_url" }, 400);
    const [{ data: active }, { data: profile }] = await Promise.all([
      admin.rpc("has_active_subscription", { p_user: user.id }),
      admin.from("profiles").select("role").eq("id", user.id).maybeSingle(),
    ]);
    if (!active && profile?.role !== "admin")
      return json({ error: "subscription_required" }, 403);
    const referer = String(body.referer ?? "").slice(0, 500);
    const userAgent = String(body.user_agent ?? "").slice(0, 300);
    return json({ proxy_url: await signedAddonProxyUrl(
      target.href, referer, userAgent) });
  }
  const material_id = body.material_id;
  if (!material_id) return json({ error: "invalid_material" }, 400);
  const { data: allowed, error: rpcError } = await admin.rpc("can_access_material",
    { p_material: material_id, p_user: user.id });
  if (rpcError) { // banco ainda sem a migração: regra antiga (assinante ativo/admin)
    const [{ data: active }, { data: profile }] = await Promise.all([
      admin.rpc("has_active_subscription", { p_user: user.id }),
      admin.from("profiles").select("role").eq("id", user.id).single(),
    ]);
    if (!active && profile?.role !== "admin")
      return json({ error: "subscription_required" }, 403);
  } else if (allowed !== true) {
    return json({ error: "subscription_required" }, 403);
  }
  const { data: mat, error: matError } = await admin.from("materials")
    .select("name,url,kind,category,group_name,availability,import_status,rights_verified_at").eq("id", material_id).eq("enabled", true).maybeSingle()
    .then((r) => r.error
      ? admin.from("materials").select("name,url,kind,category,group_name").eq("id", material_id).eq("enabled", true).maybeSingle()
      : r);
  if (matError) { // ex.: 42501 sem GRANT p/ service_role — nunca virar 404 silencioso
    console.error("entregar-material materials falhou", matError.code, matError.message);
    return json({ error: "material_lookup_failed", code: matError.code ?? null }, 500);
  }
  if (!mat) return json({ error: "not_found" }, 404);
  // Pendente de autorização: URL nunca sai, nem p/ admin por esta rota.
  if ((mat as Record<string, unknown>).import_status === "pending_authorization" &&
      !(mat as Record<string, unknown>).rights_verified_at)
    return json({ error: "pending_authorization" }, 403);
  // Canal adulto (Adultos/XXX +18/OnlyFans/Privacy) so sai com a
  // sessao +18 desbloqueada pelo PIN pessoal (area-adulta). Vale para
  // assinante E admin: sem senha, URL nenhuma (423 adult_locked).
  const matRec = mat as Record<string, unknown>;
  const isAdultChannel = matRec.kind === "channel" &&
    /(adultos?|xxx|\+18|onlyfans|privacy)/i.test(
      `${matRec.category ?? ""} ${matRec.group_name ?? ""}`);
  if (isAdultChannel) {
    const token = String(body.adult_session_token ?? "");
    if (!token) return json({ error: "adult_locked" }, 423);
    const digest = await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode(token));
    const tokenHash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0")).join("");
    const { data: session } = await admin.from("adult_sessions")
      .select("id,expires_at").eq("token_hash", tokenHash)
      .eq("user_id", user.id).maybeSingle();
    if (!session || new Date(session.expires_at) <= new Date()) {
      if (session) await admin.from("adult_sessions").delete().eq("id", session.id);
      return json({ error: "adult_locked" }, 423);
    }
    // Uso renova a janela curta de inatividade (5 min), igual area +18.
    await admin.from("adult_sessions").update({
      last_seen_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 5 * 60000).toISOString(),
    }).eq("id", session.id);
  }
  // HTTP não toca em site HTTPS (mixed content): sai pelo proxy assinado.
  // .ts vira HLS (proxy tenta a variante .m3u8 do fornecedor).
  const viaProxy = /^http:\/\//i.test(mat.url);
  const proxyUrl = await signedProxyUrl(String(material_id));
  const url = viaProxy ? proxyUrl : mat.url;
  // .ts (HTTP ou HTTPS) e canal sem extensao tocam como HLS: o proxy
  // entrega a variante .m3u8 e o player usa Hls.js. Antes, .ts HTTPS
  // ia como "stream" para o player nativo, que nao toca, e a fonte
  // viva era declarada indisponivel.
  const type = /\.ts($|\?)/i.test(mat.url) ||
      ((mat as Record<string, unknown>).kind === "channel" &&
        streamType(mat.url) === "stream")
    ? "hls" : streamType(mat.url);
  // proxy_url vai sempre: HTTPS direto costuma falhar por CORS no
  // navegador; o player tenta direto e cai para o proxy se der erro.
  return json({ name: mat.name, url, proxy_url: proxyUrl, type,
    // Player nativo (APK) toca direto do aparelho, inclusive HTTP:
    // precisa da URL original. Na web ela nao e usada (mixed content).
    original_url: mat.url,
    proxied: viaProxy,
    availability: (mat as Record<string, unknown>).availability ?? "unknown" });
});
