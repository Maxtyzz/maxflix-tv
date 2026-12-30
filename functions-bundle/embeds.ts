// MAXFLIX TV — Edge Function `embeds` em arquivo único auto-contido.
// Gerado de supabase/functions/embeds/index.ts + _shared embutido (sem imports relativos).
// Não editar à mão: regenerar a partir das fontes. Verify JWT: ON.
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
// ---- embutido: _shared/embed.ts ----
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
function validEmbedUrl(raw: unknown): string | null {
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
const validPosterUrl = (raw: unknown) => {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  try { const u = new URL(s); return u.protocol === "https:" ? u.toString() : null; }
  catch { return null; }
};
const planAllowed = (plans: string[] | null | undefined,
  planId: string | null | undefined, isAdmin: boolean) =>
  isAdmin || !plans?.length || (!!planId && plans.includes(planId));
const PLAN_IDS = ["mensal", "trimestral", "semestral", "anual"];
// Normaliza um item do catálogo JSON importado pelo admin.
// Retorna {item} ou {error} com o motivo (relatório de importação).
function normalizeEmbedItem(raw: Record<string, unknown>,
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
function canonicalEmbedUrl(raw: unknown): string | null {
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
const providerFromUrl = (url: string) => {
  const h = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  if (h.includes("youtube")) return "YouTube";
  if (h.includes("vimeo")) return "Vimeo";
  if (h.includes("dailymotion")) return "Dailymotion";
  if (h.includes("twitch")) return "Twitch";
  return h;
};
// Endpoint oEmbed OFICIAL do fornecedor (metadados permitidos: título/capa).
// Só YouTube/Vimeo; qualquer outro fornecedor = sem busca automática.
function oembedEndpoint(embedUrl: string): string | null {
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
function parseEmbedList(text: string,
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
function dedupeEmbedItems<T extends { embed_url: string }>(items: T[]) {
  const seen = new Set<string>(), unique: T[] = [], duplicates: T[] = [];
  for (const it of items) {
    if (seen.has(it.embed_url)) duplicates.push(it);
    else { seen.add(it.embed_url); unique.push(it); }
  }
  return { unique, duplicates };
}
// ---- embeds/index.ts ----
// Players incorporados (iframe/embed oficial): catálogo JSON do admin,
// página interna com o player original do fornecedor. O vídeo nunca é
// baixado/armazenado e nenhum link privado de transmissão é extraído.
// A URL de embed só sai daqui após assinatura ativa + plano permitido;
// no +18, também maioridade confirmada + sessão de PIN válida (area-adulta).
// Só fornecedor que permite incorporação e uso comercial.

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
const enc = new TextEncoder();
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)))]
    .map(x => x.toString(16).padStart(2, "0")).join("");
const META = "id,title,provider,poster_url,category,description,adult,plans,sort_order";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const jwt = auth.replace(/^Bearer\s+/i, "");
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, anonKey(),
    { global: { headers: { Authorization: auth } } });
  const { data: { user } } = jwt ? await supa.auth.getUser(jwt)
    : { data: { user: null } };
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey());
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "catalog");

  let prof = null, sub = null;
  if (user) {
    prof = (await admin.from("profiles").select("name,role")
      .eq("id", user.id).maybeSingle()).data;
    if (!prof) prof = (await supa.from("profiles").select("name,role")
      .eq("id", user.id).maybeSingle()).data;
    sub = (await admin.from("subscriptions").select("status,expires_at,plan_id")
      .eq("user_id", user.id).maybeSingle()).data;
  }
  const isAdmin = prof?.role === "admin";
  const activeSub = sub?.status === "active" && sub.expires_at &&
    new Date(sub.expires_at) > new Date();
  const entitled = isAdmin || activeSub;

  // Sessão +18: mesma da area-adulta (PIN já validado lá, hash no banco).
  async function adultSessionOk(): Promise<boolean> {
    const token = String(body.session_token ?? "");
    if (!user || !token) return false;
    const { data: session } = await admin.from("adult_sessions").select("*")
      .eq("token_hash", await sha256(token)).eq("user_id", user.id).maybeSingle();
    if (!session || new Date(session.expires_at) <= new Date()) {
      if (session) await admin.from("adult_sessions").delete().eq("id", session.id);
      return false;
    }
    await admin.from("adult_sessions").update({
      last_seen_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 5 * 60000).toISOString(),
    }).eq("id", session.id);
    return true;
  }

  // ---- catálogo: só capas/metadados, nunca a URL de embed ----
  if (action === "catalog") {
    const adult = body.adult === true;
    if (adult) {
      if (!user) return json({ error: "unauthorized" }, 401);
      if (!entitled) return json({ error: "subscription_required" }, 403);
      if (!(await adultSessionOk())) return json({ error: "adult_locked" }, 423);
    }
    const { data, error } = await admin.from("embed_videos").select(META)
      .eq("adult", adult).eq("enabled", true).eq("rights_confirmed", true)
      .order("sort_order").order("created_at");
    if (error) return json({ error: "catalog_failed", code: error.code }, 500);
    return json({ items: data ?? [] });
  }

  // ---- reprodução: entrega a URL oficial só com acesso validado ----
  if (action === "play") {
    if (!user) return json({ error: "unauthorized" }, 401);
    const { data: item } = await admin.from("embed_videos").select("*")
      .eq("id", String(body.id ?? "")).maybeSingle();
    if (!item || !item.enabled || !item.rights_confirmed)
      return json({ error: "not_found" }, 404);
    if (!entitled) return json({ error: "subscription_required" }, 403);
    if (!planAllowed(item.plans, sub?.plan_id, isAdmin))
      return json({ error: "plan_not_allowed" }, 403);
    if (item.adult && !(await adultSessionOk()))
      return json({ error: "adult_locked" }, 423);
    return json({ title: item.title, provider: item.provider,
      category: item.category, description: item.description,
      adult: item.adult, embed_url: item.embed_url });
  }

  // ---- painel admin: gerenciar URLs de embed / catálogo JSON ----
  if (action.startsWith("admin_")) {
    if (!user) return json({ error: "unauthorized" }, 401);
    if (!isAdmin) return json({ error: "forbidden",
      reason: prof ? "role_not_admin" : "profile_missing" }, 403);
    if (action === "admin_list") {
      const { data, error } = await admin.from("embed_videos").select("*")
        .order("adult").order("sort_order").order("created_at");
      if (error) return json({ error: "list_failed", code: error.code }, 500);
      return json({ items: data ?? [] });
    }
    if (action === "admin_export") {
      const { data } = await admin.from("embed_videos").select("*")
        .order("adult").order("sort_order").order("created_at");
      return json({ catalog: (data ?? []).map(({ id, created_at, updated_at, ...rest }) => rest) });
    }
    if (action === "admin_add" || action === "admin_import") {
      // Lote: JSON (items/catalog) ou lista de URLs colada (uma por linha,
      // "Título | URL | Categoria"). +18 em lote: adult=true marca todos.
      const rawItems = action === "admin_add" ? [body.item ?? body]
        : typeof body.text === "string" && body.text.trim()
          ? parseEmbedList(body.text, { adult: body.adult === true,
              category: String(body.category ?? "") || undefined })
        : (Array.isArray(body.items) ? body.items
          : Array.isArray(body.catalog) ? body.catalog : null);
      if (!rawItems) return json({ error: "invalid_catalog" }, 400);
      if (rawItems.length > 500) return json({ error: "catalog_too_big" }, 400);
      const defaults = { rights_confirmed: body.rights_confirmed === true,
        license_note: String(body.license_note ?? "") };
      const valid = [], skipped = [];
      for (const raw of rawItems) {
        const item = body.adult === true && action !== "admin_add"
          ? { ...raw, adult: true } : raw;
        const r = normalizeEmbedItem(item ?? {}, defaults);
        if (r.item) valid.push(r.item);
        else skipped.push({ title: String(raw?.title ?? raw?.name ?? ""),
          embed_url: String(raw?.embed_url ?? raw?.url ?? ""), reason: r.error });
      }
      const { unique, duplicates } = dedupeEmbedItems(valid);
      for (const d of duplicates)
        skipped.push({ title: d.title, embed_url: d.embed_url, reason: "duplicate_in_batch" });
      // Metadados permitidos só via oEmbed oficial (YouTube/Vimeo) e só com
      // uso comercial confirmado; disponibilidade = status HTTP do embed
      // (sem baixar vídeo, sem scraping de página).
      const unavailable = [];
      for (const it of unique) {
        if (body.fetch_metadata === true) {
          const ep = oembedEndpoint(it.embed_url);
          if (ep) try {
            const m = await (await fetch(ep, { signal: AbortSignal.timeout(5000) })).json();
            if (m.title && it.title === it.provider) it.title = String(m.title).slice(0, 160);
            if (!it.poster_url && m.thumbnail_url &&
                String(m.thumbnail_url).startsWith("https://"))
              it.poster_url = String(m.thumbnail_url);
            if (m.provider_name) it.provider = String(m.provider_name).slice(0, 80);
          } catch { /* metadado é opcional */ }
        }
        it.availability = "unknown"; it.last_checked_at = null;
        if (body.check_availability !== false) {
          try {
            const resp = await fetch(it.embed_url, { redirect: "follow",
              signal: AbortSignal.timeout(5000),
              headers: { "User-Agent": "MAXFLIX-TV embed check" } });
            await resp.body?.cancel().catch(() => {});
            it.last_checked_at = new Date().toISOString();
            if (resp.status === 404 || resp.status === 410) {
              it.availability = "offline"; it.enabled = false;
              unavailable.push({ title: it.title, embed_url: it.embed_url,
                reason: "unavailable_" + resp.status });
            } else if (resp.ok) it.availability = "online";
            // 401/403 = fornecedor pode restringir embed: fica unknown,
            // nunca contornar a restrição.
          } catch { /* rede/timeout: unknown */ }
        }
        it.updated_at = new Date().toISOString();
      }
      // Dedupe contra o que já existe: atualiza em vez de duplicar.
      let existing = 0;
      if (unique.length) {
        const { data: found } = await admin.from("embed_videos")
          .select("embed_url").in("embed_url", unique.map(x => x.embed_url));
        existing = found?.length ?? 0;
      }
      let imported = 0;
      if (unique.length) {
        const { data, error } = await admin.from("embed_videos")
          .upsert(unique, { onConflict: "embed_url" }).select("id");
        if (error) return json({ error: "save_failed", code: error.code }, 500);

      }
      return json({ ok: true, imported, updated_existing: existing,
        duplicates: duplicates.length, unavailable, skipped });
    }
    const id = String(body.id ?? "");
    if (!id) return json({ error: "missing_id" }, 400);
    if (action === "admin_remove") {
      await admin.from("embed_videos").delete().eq("id", id);
      return json({ ok: true });
    }
    if (action === "admin_save") {
      const r = normalizeEmbedItem(body.item ?? body, {});
      if (!r.item) return json({ error: r.error }, 400);
      const { error } = await admin.from("embed_videos")
        .update({ ...r.item, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) return json({ error: "save_failed", code: error.code }, 500);
      return json({ ok: true });
    }
    return json({ error: "unknown_action" }, 400);
  }
  return json({ error: "unknown_action" }, 400);
});
