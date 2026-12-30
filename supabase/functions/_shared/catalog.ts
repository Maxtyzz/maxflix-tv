// Parser de catálogo autorizado .m3u/.m3u8/.json (fornecedor licenciado):
// só stream HTTPS sem credencial na URL, teto de 2000 itens, categoria
// automática, tipo (canal/filme/série), tvg-id para EPG e logo.
export type Entry = {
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
export function autoCategory(name: string, group: string): string {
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
export function autoKind(name: string, group: string, url: string): Entry["kind"] {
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
export function parseM3u(text: string): Entry[] {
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
export function parseJsonCatalog(text: string): Entry[] {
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
export const streamType = (url: string) =>
  /\.m3u8($|\?)/i.test(url) ? "hls" : /\.(mp4|webm|mov|m4v)($|\?)/i.test(url) ? "file" : "stream";

export type Classified = Entry & {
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
export function parseM3uReport(text: string, rightsConfirmed: boolean,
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
export function parseJsonReport(text: string, rightsConfirmed: boolean,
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
export function summarize(items: Classified[]) {
  const count = (s: string) => items.filter((i) => i.status === s).length;
  const imported = count("imported"), duplicates = count("duplicate"),
    incompatible = count("incompatible"), unavailable = count("unavailable"),
    pending = count("pending_authorization");
  return { found: items.length, imported, duplicates, incompatible, unavailable,
    pending_authorization: pending,
    excluded: items.length - imported };
}
