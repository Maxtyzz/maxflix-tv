import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";
import { mergeReports, normalizeUrl, parseJsonReport, parseM3uReport, summarize } from "../_shared/catalog.ts";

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
