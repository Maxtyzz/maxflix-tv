// MAXFLIX TV — Edge Function `subir-lista` em arquivo único auto-contido.
// Gerado de supabase/functions/subir-lista/index.ts + _shared embutido (sem imports relativos).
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
// só stream HTTPS sem credencial na URL, teto de 2000 itens, categoria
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
    if (e && !seen.has(e.url) && out.length < 2000) { seen.add(e.url); out.push(e); }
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
    if (e && !seen.has(e.url) && out.length < 2000) { seen.add(e.url); out.push(e); }
  }
  return out;
}
const streamType = (url: string) =>
  /\.m3u8($|\?)/i.test(url) ? "hls" : /\.(mp4|webm|mov|m4v)($|\?)/i.test(url) ? "file" : "stream";

type Classified = Entry & {
  status: "imported" | "duplicate" | "incompatible" | "unavailable" | "pending_authorization";
  reason: string;
};
function classifyRaw(raw: Record<string, unknown>, seen: Set<string>,
  rightsConfirmed: boolean): Classified {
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
  if (u.protocol === "http:") return { ...base, status: "incompatible",
    reason: "Transmissão HTTP insegura: o navegador bloqueia (mixed content) em site HTTPS. Peça a mesma transmissão em HTTPS ao fornecedor." };
  if (u.protocol !== "https:") return { ...base, status: "incompatible",
    reason: "Protocolo incompatível (" + u.protocol + "); só HTTPS é aceito." };
  if (seen.has(u.href)) return { ...base, url: u.href, status: "duplicate",
    reason: "URL duplicada na lista ou já existente na grade; mantida só a primeira ocorrência." };
  seen.add(u.href);
  if (!rightsConfirmed) return { ...base, url: u.href, status: "pending_authorization",
    reason: "Pendente de autorização: direitos de distribuição não confirmados. Sem reprodução pública até regularizar." };
  return { ...base, url: u.href, status: "imported",
    reason: "Importado: HTTPS válido e autorização confirmada pelo admin." };
}
function parseM3uReport(text: string, rightsConfirmed: boolean,
  existingUrls: Set<string> = new Set()): Classified[] {
  const out: Classified[] = []; let pending: Record<string, unknown> | null = null;
  const seen = new Set(existingUrls);
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim(); if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      if (pending) out.push(classifyRaw({ ...pending, url: "" }, seen, rightsConfirmed));
      const comma = line.indexOf(",");
      const attr = (n: string) => line.match(new RegExp(n + '="([^"]*)"'))?.[1] ?? "";
      pending = { name: attr("tvg-name") || (comma >= 0 ? line.slice(line.lastIndexOf(",") + 1) : ""),
        group: attr("group-title"), logo: attr("tvg-logo"), tvg_id: attr("tvg-id") };
      continue;
    }
    if (line.startsWith("#")) continue;
    out.push(classifyRaw({ ...(pending ?? {}), url: line }, seen, rightsConfirmed));
    pending = null;
    if (out.length >= 2000) break;
  }
  if (pending && out.length < 2000)
    out.push(classifyRaw({ ...pending, url: "" }, seen, rightsConfirmed));
  return out;
}
function parseJsonReport(text: string, rightsConfirmed: boolean,
  existingUrls: Set<string> = new Set()): Classified[] {
  let data: unknown; try { data = JSON.parse(text); } catch { return []; }
  const d = data as Record<string, unknown>;
  const list = Array.isArray(data) ? data
    : (d.channels ?? d.items ?? d.videos ?? d.movies ?? d.series ?? d.catalog);
  if (!Array.isArray(list)) return [];
  const seen = new Set(existingUrls);
  return list.slice(0, 2000).map((item) => {
    const it = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return classifyRaw({ name: it.name ?? it.title,
      group: it.group ?? it.category ?? it.genre,
      logo: it.logo ?? it.image ?? it.poster ?? it.thumbnail,
      tvg_id: it.tvg_id ?? it.tvgId ?? it.epg_id ?? it.id,
      url: it.url ?? it.stream ?? it.link ?? it.src ?? it.file }, seen, rightsConfirmed);
  });
}
function summarize(items: Classified[]) {
  const count = (s: string) => items.filter((i) => i.status === s).length;
  const imported = count("imported"), duplicates = count("duplicate"),
    incompatible = count("incompatible"), unavailable = count("unavailable"),
    pending = count("pending_authorization");
  return { found: items.length, imported, duplicates, incompatible, unavailable,
    pending_authorization: pending,
    excluded: items.length - imported };
}
// ---- subir-lista/index.ts ----
// Importador com relatório completo e transparência total: cada item
// encontrado é classificado (importado, duplicado, incompatível,
// indisponível ou pendente de autorização) com motivo individual.
// Pendente NÃO entra na grade e não reproduz publicamente.
// Ex.: lista com 357 itens, 269 HTTPS e 88 HTTP => 357 encontrados,
// 269 importados (com autorização confirmada), 88 excluídos incompatíveis.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single();
  if (profile?.role !== "admin") return json({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({}));
  const { filename, content, rights_confirmed, license_note, replace,
    provider, epg_url, access_level, demo_seconds } = body;
  const rights = rights_confirmed === true;
  if (rights && !String(license_note ?? "").trim())
    return json({ error: "license_note_required" }, 400);
  const name = String(filename ?? "").toLowerCase();
  const isM3u = /\.(m3u8?|txt)$/.test(name), isJson = name.endsWith(".json");
  if (!isM3u && !isJson) return json({ error: "invalid_file" }, 400);
  if (replace === true)
    await admin.from("materials").delete().neq("id", "00000000-0000-0000-0000-000000000000");
  const { data: existing } = await admin.from("materials").select("url").limit(5000);
  const existingUrls = new Set((existing ?? []).map((r) => r.url));
  const items = isM3u
    ? parseM3uReport(String(content ?? ""), rights, replace ? new Set() : existingUrls)
    : parseJsonReport(String(content ?? ""), rights, replace ? new Set() : existingUrls);
  if (!items.length) return json({ error: "empty_catalog" }, 400);
  const summary = summarize(items);
  const access = ["subscriber", "admin", "free"].includes(access_level) ? access_level : "subscriber";
  const seconds = Math.min(3600, Math.max(10, Number(demo_seconds) || 60));
  // Só importados entram na grade; pendentes/incompatíveis ficam no relatório.
  const materialIdByUrl = new Map<string, string>();
  const imported = items.filter((i) => i.status === "imported");
  for (let i = 0; i < imported.length; i += 200) {
    const rows = imported.slice(i, i + 200).map((e, j) => ({
      name: e.name, group_name: e.group_name, logo_url: e.logo_url, url: e.url,
      tvg_id: e.tvg_id, epg_id: e.epg_id, category: e.category, kind: e.kind,
      enabled: true, sort_order: i + j, provider: String(provider ?? "").slice(0, 120),
      access_level: access, demo_seconds: seconds, availability: "unknown",

      rights_verified_at: new Date().toISOString(),
      license_note: String(license_note ?? "").slice(0, 500) }));
    let { data, error } = await admin.from("materials")
      .upsert(rows, { onConflict: "url" }).select("id,url");
    if (error) { // banco sem migração: colunas antigas
      const legacy = rows.map(({ name, group_name, logo_url, url, enabled,
        rights_verified_at, license_note }) =>
        ({ name, group_name, logo_url, url, enabled, rights_verified_at, license_note }));
      ({ data, error } = await admin.from("materials").insert(legacy).select("id,url"));
    }
    if (error) return json({ error: "insert_failed", detail: error.message }, 500);
    (data ?? []).forEach((r) => materialIdByUrl.set(r.url, r.id));
  }
  let reportId: string | null = null;
  const { data: report } = await admin.from("import_reports").insert({
    filename: String(filename ?? "").slice(0, 200),
    provider: String(provider ?? "").slice(0, 120), ...summary,
    rights_confirmed: rights, license_note: String(license_note ?? "").slice(0, 500),
    created_by: user.id }).select("id").single();
  reportId = report?.id ?? null;
  if (reportId) {
    for (let i = 0; i < items.length; i += 500) {
      await admin.from("import_items").insert(items.slice(i, i + 500).map((e) => ({
        report_id: reportId, material_id: materialIdByUrl.get(e.url) ?? null,
        name: e.name, category: e.category, group_name: e.group_name,
        logo_url: e.logo_url, tvg_id: e.tvg_id, epg_id: e.epg_id, kind: e.kind,
        url: e.url, status: e.status, reason: e.reason })));
    }
  }
  if (String(epg_url ?? "").startsWith("https://")) {
    await admin.from("settings").upsert(
      { key: "epg_url", value: String(epg_url).slice(0, 500) }, { onConflict: "key" });
  }
  return json({ ok: true, report_id: reportId, ...summary,
    categories: [...new Set(items.map((i) => i.category))],
    with_logo: items.filter((i) => i.logo_url).length,
    with_epg_id: items.filter((i) => i.epg_id).length,
    items: items.map((i) => ({ name: i.name, category: i.category,
      logo_url: i.logo_url, status: i.status, reason: i.reason })) });
});
