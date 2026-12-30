import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";

// Grade de canais premium SEM URL: visitante vê nome/logo/categoria/EPG
// com cadeado; assinante ativo vê o que pode assistir (accessible).
// Liberação real continua em entregar-material via can_access_material.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let userId: string | null = null, isAdmin = false;
  const auth = req.headers.get("Authorization") ?? "";
  if (auth) {
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } });
    const jwt = auth.replace(/^Bearer\s+/i, "");
    const { data: { user } } = await supa.auth.getUser(jwt);
    userId = user?.id ?? null;
    if (userId) {
      const { data: profile } = await admin.from("profiles").select("role").eq("id", userId).single();
      isAdmin = profile?.role === "admin";
    }
  }
  const cols = "id,name,group_name,logo_url,enabled,tvg_id,epg_id,category,kind,provider," +
    "availability,last_checked_at,demo_enabled,demo_seconds,access_level,sort_order,import_status,rights_verified_at";
  // Paginado 1000/lote: sem isso o PostgREST corta a grade em 1000 canais.
  const fetchAll = async (select: string, legacy: boolean) => {
    const all: Record<string, unknown>[] = [];
    for (let from = 0; ; from += 1000) {
      let q = admin.from("materials").select(select).eq("enabled", true);
      q = legacy ? q.order("group_name").order("name")
        : q.order("sort_order").order("category").order("name");
      const { data, error } = await q.range(from, from + 999);
      if (error) return { data: null, error };
      all.push(...((data ?? []) as Record<string, unknown>[]));
      if (!data || data.length < 1000) break;
    }
    return { data: all, error: null };
  };
  let { data: items, error } = await fetchAll(cols, false);
  if (error) { // banco ainda sem a migração canais premium
    const legacy = await fetchAll("id,name,group_name,logo_url", true);
    items = legacy.data as typeof items; error = legacy.error;
  }
  if (error) return json({ error: "catalog_failed" }, 500);
  // Pendente de autorização nunca aparece na grade (nem p/ admin aqui:
  // ele gerencia pendentes no painel). enabled=false já barra; o filtro
  // de import_status é defesa em profundidade se algo ativar na mão.
  const list = (items ?? []).filter((i: Record<string, unknown>) =>
    // Autorizado (rights_verified_at) nunca some por status antigo.
    !(i.import_status === "pending_authorization" && !i.rights_verified_at) &&
    (isAdmin || i.access_level === undefined || ["subscriber", "free"].includes(String(i.access_level))));
  // EPG agora/a seguir por epg_id
  const now = new Date().toISOString();
  const { data: epg } = await admin.from("epg_programs")
    .select("material_id,epg_id,title,description,starts_at,ends_at")
    .gte("ends_at", now).order("starts_at").limit(4000);
  const epgBy = new Map<string, Record<string, unknown>[]>();
  for (const p of epg ?? []) {
    const key = String(p.material_id ?? p.epg_id);
    if (!epgBy.has(key)) epgBy.set(key, []);
    if ((epgBy.get(key)?.length ?? 0) < 2) epgBy.get(key)?.push(p);
  }
  // Admin libera tudo sem RPC; assinante em paralelo (antes era 1 RPC
  // sequencial por canal: 280 canais = grade travada em skeleton).
  const rows = list as Record<string, unknown>[];
  const access = new Map<string, boolean>();
  if (userId && !isAdmin) {
    for (let k = 0; k < rows.length; k += 50) {
      await Promise.all(rows.slice(k, k + 50).map(async (i) => {
        if (i.access_level === "free") { access.set(String(i.id), true); return; }
        const { data } = await admin.rpc("can_access_material",
          { p_material: i.id, p_user: userId });
        access.set(String(i.id), data === true);
      }));
    }
  }
  const out = rows.map((i) => {
    const accessible = isAdmin || access.get(String(i.id)) === true;
    return { ...i, accessible, locked: !accessible,
      epg: epgBy.get(String(i.id)) ?? epgBy.get(String(i.epg_id ?? "")) ?? [] };
  });
  return json({ items: out });
});
