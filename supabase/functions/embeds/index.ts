import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";
import { normalizeEmbedItem, planAllowed, parseEmbedList, dedupeEmbedItems, oembedEndpoint } from "../_shared/embed.ts";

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
        imported = data?.length ?? unique.length;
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
