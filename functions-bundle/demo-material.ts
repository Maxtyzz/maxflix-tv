// MAXFLIX TV — Edge Function `demo-material` em arquivo único auto-contido.
// Gerado de supabase/functions/demo-material/index.ts + _shared embutido (sem imports relativos).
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

// ---- demo-material/index.ts ----
// Demonstração por canal com controle no servidor: uma sessão por
// aparelho (fingerprint com hash) e canal; tempo = demo_seconds do canal.
// Assinante ativo/admin não consome demonstração (usa entregar-material).
async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const { material_id, fingerprint } = await req.json().catch(() => ({}));
  if (!material_id || !String(fingerprint ?? "").trim())
    return json({ error: "invalid_demo" }, 400);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: mat } = await admin.from("materials")
    .select("name,url,enabled,demo_enabled,demo_seconds,availability")
    .eq("id", material_id).single();
  if (!mat?.enabled || !mat.demo_enabled) return json({ error: "demo_unavailable" }, 403);
  if (mat.availability === "offline") return json({ error: "channel_offline" }, 503);
  const seconds = Math.min(3600, Math.max(10, Number(mat.demo_seconds) || 60));
  const hash = await sha256(String(fingerprint).slice(0, 200));
  const { data: existing } = await admin.from("demo_sessions")
    .select("id,expires_at").eq("material_id", material_id)
    .eq("fingerprint_hash", hash).single();
  if (existing) return json({ error: "demo_used", seconds }, 409);
  const { error } = await admin.from("demo_sessions").insert({
    material_id, fingerprint_hash: hash,
    expires_at: new Date(Date.now() + seconds * 1000).toISOString() });
  if (error) return json({ error: "demo_used", seconds }, 409);
  return json({ name: mat.name, url: mat.url, type: streamType(mat.url), seconds });
});
