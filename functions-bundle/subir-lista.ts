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

// ---- subir-lista/index.ts ----
// Importador com relatório completo e transparência total: cada item
// encontrado é classificado (importado, duplicado, incompatível,
// indisponível ou pendente de autorização) com motivo individual.
// Importação técnica separada da aprovação de direitos: pendente é
// CADASTRADO em materials (enabled=false, import_status=
// pending_authorization), invisível ao cliente e sem reprodução, para
// interface/categorias/EPG/verificação não travarem por licença. Só
// publica (enabled=true) com autorização do fornecedor (uma por
// fornecedor, reutilizável; nota de licença é opcional). Importação pendente nunca rebaixa
// nem apaga canal já autorizado.
// Sem try/catch, qualquer exceção virava 500 em texto puro e o painel
// mostrava só "Edge Function returned a non-2xx status code", sem o
// motivo. Agora o erro real volta em JSON (error/detail) para o toast.
const handleImport = async (req: Request) => {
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
  // Licença simplificada: nota NÃO é obrigatória (nem por canal, nem na
  // importação). Vale UMA autorização por fornecedor: se já existe
  // licença válida cadastrada p/ ele, os canais dele publicam sozinhos;
  // confirmar direitos cadastra/atualiza essa autorização do fornecedor.
  const rightsDeclared = rights_confirmed === true;
  const providerNameEarly = String(provider ?? "").trim().slice(0, 120);
  let providerLicenseNote = "";
  let providerAuthorized = false;
  if (providerNameEarly) {
    const { data: lic } = await admin.from("provider_licenses")
      .select("license_note,valid")
      .eq("provider_key", providerNameEarly.toLowerCase()).maybeSingle();
    if (lic?.valid) { providerAuthorized = true;
      providerLicenseNote = String(lic.license_note ?? ""); }
  }
  const rights = rightsDeclared || providerAuthorized;
  const effectiveNote = String(license_note ?? "").trim().slice(0, 500) ||
    providerLicenseNote;
  if (rightsDeclared && providerNameEarly) {
    await admin.from("provider_licenses").upsert({
      provider_key: providerNameEarly.toLowerCase(),
      provider: providerNameEarly, license_note: effectiveNote,
      valid: true, updated_at: new Date().toISOString() },
      { onConflict: "provider_key" });
  }
  // Uma lista (filename/content, formato antigo) OU várias ao mesmo tempo
  // (lists: [{filename, content}]): todas somam numa importação só.
  const rawLists = Array.isArray(body.lists) && body.lists.length
    ? body.lists.slice(0, 20)
    : [{ filename, content }];
  const lists = rawLists.map((l: Record<string, unknown>) => ({
    filename: String(l?.filename ?? "lista.m3u"),
    content: String(l?.content ?? "") }))
    .filter((l) => l.content.trim());
  const validList = (n: string) => /\.(m3u8?|txt|json)$/.test(n.toLowerCase());
  if (!lists.length || lists.some((l) => !validList(l.filename)))
    return json({ error: "invalid_file" }, 400);
  const reportFilename = lists.map((l) => l.filename).join(" + ").slice(0, 200);
  // "Substituir" NÃO apaga antes: primeiro grava os novos (upsert) e só
  // depois remove os antigos que não vieram na lista. Se a gravação
  // falhar, o catálogo atual fica intacto (antes: apagava, falhava no
  // upsert e a grade ficava vazia).
  // Compara com TODOS os registros existentes (paginado: o PostgREST corta
  // em 1000/lote, e o limite antigo escondia duplicados acima disso).
  type Existing = { id: string; url: string; logo_url?: string | null;
    tvg_id?: string | null; epg_id?: string | null; provider?: string;
    sort_order?: number; availability?: string; enabled?: boolean;
    import_status?: string; rights_verified_at?: string | null;
    license_note?: string | null; access_level?: string };
  const existingByUrl = new Map<string, Existing>();
  {
    const cols = "id,url,logo_url,tvg_id,epg_id,provider,sort_order,availability," +
      "enabled,import_status,rights_verified_at,license_note,access_level";
    for (let from = 0; ; from += 1000) {
      let { data, error } = await admin.from("materials").select(cols)
        .order("id").range(from, from + 999);
      if (error) // banco sem migração premium: só id/url existem
        ({ data, error } = await admin.from("materials").select("id,url")
          .order("id").range(from, from + 999));
      if (error) return json({ error: "existing_lookup_failed", detail: error.message }, 500);
      (data ?? []).forEach((r: Existing) => existingByUrl.set(normalizeUrl(r.url), r));
      if (!data || data.length < 1000) break;
    }
  }
  const existingSet = new Set(existingByUrl.keys());
  const items = mergeReports(lists.map((l) =>
    l.filename.toLowerCase().endsWith(".json")
      ? parseJsonReport(l.content, rights, existingSet)
      : parseM3uReport(l.content, rights, existingSet)));
  if (!items.length) return json({ error: "empty_catalog" }, 400);
  const access = ["subscriber", "admin", "free"].includes(access_level) ? access_level : "subscriber";
  const seconds = Math.min(3600, Math.max(10, Number(demo_seconds) || 60));
  const providerName = String(provider ?? "").slice(0, 120);
  // Novos (imported) + existentes (updated) + pendentes de autorização
  // vão por UPSERT na URL: materials_url_unique continua no banco, nada
  // é duplicado nem apagado. Pendente grava desativado/invisível.
  // Incompatíveis/duplicados ficam só no relatório.
  const materialIdByUrl = new Map<string, string>(
    [...existingByUrl].map(([url, r]) => [url, r.id]));
  const toWrite = items.filter((i) => ["imported", "updated", "pending_authorization"]
    .includes(i.status));
  let nextSort = Math.max(-1, ...[...existingByUrl.values()]
    .map((r) => Number(r.sort_order) || 0)) + 1;
  const now = new Date().toISOString();
  // Dedupe defensivo do lote: upsert com a mesma URL 2x no mesmo comando
  // falha ("cannot affect row a second time") mesmo com ON CONFLICT.
  const rowByUrl = new Map<string, Record<string, unknown>>();
  for (const e of toWrite) {
    const prev = existingByUrl.get(e.url);
    // Canal já autorizado (rights_verified_at) nunca fica invisível por
    // status pendente antigo: publica de novo automaticamente.
    const pending = e.status === "pending_authorization" &&
      !prev?.rights_verified_at;
    // Já autorizado/publicado: importação sem direitos NÃO rebaixa,
    // não desativa e não troca a licença — registro preservado.
    if (pending && prev && prev.import_status !== "pending_authorization" &&
        (prev.rights_verified_at || prev.enabled)) {
      e.reason = "Já estava autorizado e publicado: importação pendente não rebaixou nem alterou os direitos deste canal.";
      continue;
    }
    rowByUrl.set(e.url, {
      name: e.name, group_name: e.group_name,
      logo_url: e.logo_url ?? prev?.logo_url ?? null, url: e.url,
      tvg_id: e.tvg_id ?? prev?.tvg_id ?? null,
      epg_id: e.epg_id ?? prev?.epg_id ?? null,
      category: e.category, kind: e.kind,
      // Pendente: cadastrado mas desativado = fora da grade do cliente,
      // sem demo e sem entrega de URL até aprovar a licença.
      enabled: !pending,
      sort_order: prev ? (Number(prev.sort_order) || 0) : nextSort++,
      provider: providerName || prev?.provider || "",
      access_level: pending ? (prev?.access_level ?? access) : access,
      demo_seconds: seconds,
      availability: prev?.availability ?? "unknown",
      import_status: pending ? "pending_authorization" : "imported",
      block_reason: pending
        ? "Pendente de autorização: aguardando aprovação da licença do fornecedor."
        : null,
      rights_verified_at: pending ? null : now,
      license_note: pending ? (prev?.license_note ?? "")
        : (effectiveNote || prev?.license_note || "") });
  }
  const rows = [...rowByUrl.values()];
  const legacyOf = (r: Record<string, unknown>) => ({
    name: r.name, group_name: r.group_name, logo_url: r.logo_url, url: r.url,
    enabled: r.enabled, rights_verified_at: r.rights_verified_at,
    license_note: r.license_note });
  for (let i = 0; i < rows.length; i += 200) {
    const batch = rows.slice(i, i + 200);
    let { data, error } = await admin.from("materials")
      .upsert(batch, { onConflict: "url" }).select("id,url");
    if (error) { // banco sem migração: colunas antigas, mas AINDA upsert
      // (o insert puro antigo era o que batia em materials_url_unique).
      ({ data, error } = await admin.from("materials")
        .upsert(batch.map(legacyOf), { onConflict: "url" }).select("id,url"));
    }
    if (error) { // último recurso linha a linha: um canal ruim não derruba
      // o lote; existente atualiza pelo id, novo insere, conflito vira update.
      data = [];
      for (const r of batch) {
        const prev = existingByUrl.get(String(r.url));
        let res = prev
          ? await admin.from("materials").update(legacyOf(r)).eq("id", prev.id).select("id,url")
          : await admin.from("materials").insert(legacyOf(r)).select("id,url");
        if (res.error && !prev)
          res = await admin.from("materials").update(legacyOf(r))
            .eq("url", r.url).select("id,url");
        if (res.error) {
          const item = items.find((x) => x.url === r.url &&
            ["imported", "updated", "pending_authorization"].includes(x.status));
          if (item) { item.status = "unavailable";
            item.reason = "Ignorado: falha ao gravar (" + res.error.message + "). Registro existente preservado."; }
        } else (res.data ?? []).forEach((x) => data!.push(x));
      }
      error = null;
    }
    (data ?? []).forEach((r) => materialIdByUrl.set(normalizeUrl(r.url), r.id));
  }
  // Substituir seguro: novos já gravados; remove só os antigos fora da
  // lista. Só em importação AUTORIZADA: importação pendente nunca apaga
  // catálogo. Erro aqui vira aviso, não derruba a importação feita.
  let replacedRemoved = 0, replaceWarning = "";
  if (replace === true && rights && rows.length) {
    const staleIds = [...existingByUrl.entries()]
      .filter(([url]) => !rowByUrl.has(url)).map(([, r]) => r.id);
    for (let i = 0; i < staleIds.length; i += 200) {
      const { error } = await admin.from("materials").delete()
        .in("id", staleIds.slice(i, i + 200));
      if (error) { replaceWarning = error.message; break; }
      replacedRemoved += Math.min(200, staleIds.length - i);
    }
  }
  const summary = summarize(items); // depois da gravação: falha vira ignorado
  let reportId: string | null = null;
  const { data: report } = await admin.from("import_reports").insert({
    filename: reportFilename,
    provider: providerName, found: summary.found, imported: summary.imported,
    excluded: summary.excluded, duplicates: summary.duplicates,
    incompatible: summary.incompatible, unavailable: summary.unavailable,
    pending_authorization: summary.pending_authorization,
    rights_confirmed: rights, license_note: effectiveNote,
    created_by: user.id }).select("id").single();
  reportId = report?.id ?? null;
  if (reportId) {
    for (let i = 0; i < items.length; i += 500) {
      await admin.from("import_items").insert(items.slice(i, i + 500).map((e) => ({
        report_id: reportId, material_id: materialIdByUrl.get(normalizeUrl(e.url)) ?? null,
        name: e.name, category: e.category, group_name: e.group_name,
        logo_url: e.logo_url, tvg_id: e.tvg_id, epg_id: e.epg_id, kind: e.kind,
        url: e.url, status: e.status === "updated" ? "imported" : e.status,
        reason: e.reason })));
    }
  }
  if (String(epg_url ?? "").startsWith("https://")) {
    await admin.from("settings").upsert(
      { key: "epg_url", value: String(epg_url).slice(0, 500) }, { onConflict: "key" });
  }
  return json({ ok: true, report_id: reportId, lists: lists.length,
    replaced_removed: replacedRemoved, replace_warning: replaceWarning, ...summary,
    categories: [...new Set(items.map((i) => i.category))],
    with_logo: items.filter((i) => i.logo_url).length,
    with_epg_id: items.filter((i) => i.epg_id).length,
    items: items.map((i) => ({ name: i.name, category: i.category,
      logo_url: i.logo_url, status: i.status, reason: i.reason })) });
};
Deno.serve(async (req) => {
  try { return await handleImport(req); }
  catch (e) { return json({ error: "import_failed",
    detail: String((e as Error)?.message ?? e).slice(0, 300) }, 500); }
});
