// Regras puras dos embeds (testáveis): só URL oficial de incorporação
// HTTPS do fornecedor. Nada de baixar vídeo nem extrair link de transmissão
// (arquivo/stream direto é recusado); uso comercial só com confirmação do
// admin (rights_confirmed + nota de licença) na função.
const EMBED_HOSTS = new Set([
  "www.youtube.com", "youtube.com", "www.youtube-nocookie.com",
  "youtube-nocookie.com", "player.vimeo.com", "www.dailymotion.com",
  "player.twitch.tv", "open.spotify.com", "geo.dailymotion.com",
]);
const STREAM_EXT = /\.(m3u8|mpd|mp4|mkv|webm|mov|avi|ts)($|\?)/i;
export function validEmbedUrl(raw: unknown): string | null {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || host === "localhost" || host.endsWith(".local"))
    return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return null; // IP direto, não fornecedor
  if (STREAM_EXT.test(u.pathname + u.search)) return null; // stream, não embed
  const looksEmbed = /\/(embed|player|video|videos|watch)(\/|$|\?)/i
    .test(u.pathname) || EMBED_HOSTS.has(host);
  if (!looksEmbed) return null;
  return u.toString();
}
export const validPosterUrl = (raw: unknown) => {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  try { const u = new URL(s); return u.protocol === "https:" ? u.toString() : null; }
  catch { return null; }
};
export const planAllowed = (plans: string[] | null | undefined,
  planId: string | null | undefined, isAdmin: boolean) =>
  isAdmin || !plans?.length || (!!planId && plans.includes(planId));
const PLAN_IDS = ["mensal", "trimestral", "semestral", "anual"];
// Normaliza um item do catálogo JSON importado pelo admin.
// Retorna {item} ou {error} com o motivo (relatório de importação).
export function normalizeEmbedItem(raw: Record<string, unknown>,
  defaults: { rights_confirmed?: boolean; license_note?: string } = {}) {
  const embed_url = canonicalEmbedUrl(raw.embed_url ?? raw.url ?? raw.embed);
  if (!embed_url) return { error: "invalid_embed_url" };
  const title = String(raw.title ?? raw.name ?? "").trim().slice(0, 160) ||
    providerFromUrl(embed_url);
  const poster_url = validPosterUrl(raw.poster_url ?? raw.poster ?? raw.cover);
  if (poster_url === null) return { error: "invalid_poster_url" };
  const rights = raw.rights_confirmed === true || defaults.rights_confirmed === true;
  const license = String(raw.license_note ?? defaults.license_note ?? "")
    .trim().slice(0, 500);
  if (!rights) return { error: "rights_not_confirmed" };
  if (!license) return { error: "missing_license_note" };
  const plans = Array.isArray(raw.plans)
    ? raw.plans.map(String).filter(p => PLAN_IDS.includes(p)) : [];
  return { item: {
    title, embed_url, poster_url,
    provider: String(raw.provider ?? "").trim().slice(0, 80) || providerFromUrl(embed_url),
    category: String(raw.category ?? "Vídeos").trim().slice(0, 60) || "Vídeos",
    description: String(raw.description ?? "").trim().slice(0, 1000),
    adult: raw.adult === true || raw.adult === "true" || raw.age === "18+",
    plans, enabled: raw.enabled !== false,
    rights_confirmed: true, license_note: license,
    sort_order: Number.isFinite(Number(raw.sort_order)) ? Number(raw.sort_order) : 0,
  } };
}

// URL oficial de incorporação canônica: converte link público conhecido
// (YouTube/Vimeo) para o embed oficial do fornecedor e remove parâmetros
// de rastreio. Não extrai stream nem faz scraping de página.
export function canonicalEmbedUrl(raw: unknown): string | null {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const yt = host === "youtube.com" || host === "youtube-nocookie.com"
    ? (u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{6,})/)?.[1] ||
       u.searchParams.get("v"))
    : host === "youtu.be" ? u.pathname.slice(1).split("/")[0] : null;
  if (yt && /^[\w-]{6,}$/.test(yt))
    return `https://www.youtube-nocookie.com/embed/${yt}`;
  if (host === "vimeo.com") {
    const id = u.pathname.match(/^\/(\d+)/)?.[1];
    if (id) return `https://player.vimeo.com/video/${id}`;
  }
  const valid = validEmbedUrl(u.toString());
  if (!valid) return null;
  const c = new URL(valid);
  for (const k of [...c.searchParams.keys()])
    if (/^(utm_|si$|feature$|ref$|fbclid$|gclid$)/i.test(k))
      c.searchParams.delete(k);
  c.hash = "";
  return c.toString();
}
export const providerFromUrl = (url: string) => {
  const h = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  if (h.includes("youtube")) return "YouTube";
  if (h.includes("vimeo")) return "Vimeo";
  if (h.includes("dailymotion")) return "Dailymotion";
  if (h.includes("twitch")) return "Twitch";
  return h;
};
// Endpoint oEmbed OFICIAL do fornecedor (metadados permitidos: título/capa).
// Só YouTube/Vimeo; qualquer outro fornecedor = sem busca automática.
export function oembedEndpoint(embedUrl: string): string | null {
  const h = new URL(embedUrl).hostname.toLowerCase();
  if (h.includes("youtube"))
    return "https://www.youtube.com/oembed?format=json&url=" +
      encodeURIComponent(embedUrl.replace("youtube-nocookie.com/embed/",
        "youtube.com/watch?v="));
  if (h.includes("vimeo"))
    return "https://vimeo.com/api/oembed.json?url=" + encodeURIComponent(embedUrl);
  return null;
}
// Lista em lote colada pelo admin: uma URL por linha, opcional
// "Título | URL | Categoria" (também aceita ; ou tab como separador).
export function parseEmbedList(text: string,
  defaults: { adult?: boolean; category?: string } = {}) {
  const items: Record<string, unknown>[] = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const parts = t.split(/\s*[|;\t]\s*/).filter(Boolean);
    const urlPart = parts.find(p => /^https:\/\//i.test(p));
    if (!urlPart) { items.push({ title: t, embed_url: "" }); continue; }
    const others = parts.filter(p => p !== urlPart);
    items.push({ title: others[0] ?? "", embed_url: urlPart,
      category: others[1] ?? defaults.category ?? "Vídeos",
      adult: defaults.adult === true });
  }
  return items;
}
// Dedupe dentro do lote pela URL canônica; devolve únicos + duplicados.
export function dedupeEmbedItems<T extends { embed_url: string }>(items: T[]) {
  const seen = new Set<string>(), unique: T[] = [], duplicates: T[] = [];
  for (const it of items) {
    if (seen.has(it.embed_url)) duplicates.push(it);
    else { seen.add(it.embed_url); unique.push(it); }
  }
  return { unique, duplicates };
}
