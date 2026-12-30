import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";
import { parseJsonReport, parseM3uReport, summarize } from "../_shared/catalog.ts";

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
      import_status: "imported", block_reason: null,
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
