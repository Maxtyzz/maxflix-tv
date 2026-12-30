// MAXFLIX TV — Edge Function `verificar-canais` em arquivo único auto-contido.
// Gerado de supabase/functions/verificar-canais/index.ts + _shared embutido (sem imports relativos).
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

// ---- verificar-canais/index.ts ----
// Verificação periódica das transmissões: admin logado ou cron com
// header x-cron-secret = CHANNEL_CHECK_SECRET. Atualiza disponibilidade,
// last_checked_at e o histórico channel_health_checks. Nunca devolve URL.
//
// Tempo limitado de propósito: verificar 200 canais em lotes de 10 com
// timeout de 8s por canal passava de 160s no pior caso e a requisição
// morria no gateway ("Failed to send a request to the Edge Function"),
// mesmo com a função publicada. Agora: 5s por canal cobrindo também a
// leitura do corpo (só os primeiros bytes), 20 em paralelo e teto geral
// de 55s — se estourar, devolve resultado parcial em vez de cair.
const PROBE_TIMEOUT_MS = 5000;
const BATCH_DEADLINE_MS = 55000;
const CONCURRENCY = 20;
async function probe(url: string): Promise<{ ok: boolean; http: number; err: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    const r = await fetch(url, { method: "GET", signal: ctrl.signal,
      headers: { Range: "bytes=0-2048" }, redirect: "follow" });
    let text = "";
    if (/\.m3u8($|\?)/i.test(url) && r.body) {
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      while (text.length < 4096) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
      }
      try { await reader.cancel(); } catch { /* ignore */ }
    } else {
      try { await r.body?.cancel(); } catch { /* ignore */ }
    }
    const ok = r.ok && (!text || text.includes("#EXTM3U"));
    return { ok, http: r.status, err: ok ? "" : "HTTP " + r.status };
  } catch (e) {
    return { ok: false, http: 0,
      err: String((e as Error)?.message ?? e).slice(0, 200) };
  } finally { clearTimeout(timer); }
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const cronSecret = Deno.env.get("CHANNEL_CHECK_SECRET") ?? "";
  const isCron = cronSecret && req.headers.get("x-cron-secret") === cronSecret;
  if (!isCron) {
    const auth = req.headers.get("Authorization") ?? "";
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await supa.auth.getUser();
    if (!user) return json({ error: "unauthorized" }, 401);
    const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).single();
    if (profile?.role !== "admin") return json({ error: "forbidden" }, 403);
  }
  const body = await req.json().catch(() => ({}));
  if (body.import_item_id) {
    const { data: item } = await admin.from("import_items")
      .select("*").eq("id", body.import_item_id).single();
    if (!item) return json({ error: "not_found" }, 404);
    let status = item.status, reason = item.reason, availability = "unknown", http = 0;
    let u: URL | null = null;
    try { u = new URL(item.url); } catch { /* inválida */ }
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:") ||
        u.username || u.password) {
      status = "incompatible"; availability = "offline";
      reason = !u ? "URL inválida."
        : "URL incompatível; só HTTP/HTTPS sem usuário/senha é aceito (HTTP toca via proxy).";
    } else {
      const p = await probe(item.url);
      http = p.http;
      availability = p.ok ? "online" : "offline";
      if (!p.ok && p.err && !p.err.startsWith("HTTP "))
        reason = "Indisponível na revalidação: " + p.err.slice(0, 160);
      if (availability === "offline" && item.status === "imported") {
        status = "unavailable";
        if (!reason.startsWith("Indisponível"))
          reason = "Indisponível na revalidação (HTTP " + http + "). Canal mantido fora de reprodução até voltar.";
      } else if (availability === "online" && item.status === "unavailable") {
        status = "imported"; reason = "Revalidado: transmissão online novamente.";
      } else if (item.status === "pending_authorization") {
        // Verificação técnica anda sem licença; status pendente preservado.
        reason = availability === "online"
          ? "Transmissão online, mas segue pendente de autorização: cadastrado e invisível ao cliente até aprovar a licença do fornecedor."
          : "Transmissão offline na verificação e segue pendente de autorização: invisível ao cliente até aprovar a licença do fornecedor.";
      }
    }
    await admin.from("import_items").update({ status, reason, availability,
      last_checked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", item.id);
    if (item.material_id) await admin.from("materials").update({
      availability, last_checked_at: new Date().toISOString(),
      // Nunca apagar o pendente numa revalidação técnica.
      import_status: status === "pending_authorization" ? "pending_authorization"
        : status === "unavailable" ? "unavailable" : "imported",
      block_reason: status === "imported" ? null : reason,
      updated_at: new Date().toISOString() }).eq("id", item.material_id);
    return json({ ok: true, id: item.id, name: item.name, status, reason,
      availability, http_status: http });
  }
  const limit = Math.min(500, Math.max(1, Number(body.limit) || 200));
  // Publicados + pendentes de autorização: a verificação técnica não
  // espera licença (pendente continua invisível ao cliente).
  let q = admin.from("materials").select("id,name,url")
    .or("enabled.eq.true,import_status.eq.pending_authorization")
    .order("last_checked_at", { ascending: true, nullsFirst: true }).limit(limit);
  if (Array.isArray(body.ids) && body.ids.length) q = q.in("id", body.ids.slice(0, 500));
  let { data: items, error } = await q;
  if (error) { // banco sem a coluna import_status: só publicados
    let legacy = admin.from("materials").select("id,name,url").eq("enabled", true)
      .order("last_checked_at", { ascending: true, nullsFirst: true }).limit(limit);
    if (Array.isArray(body.ids) && body.ids.length)
      legacy = legacy.in("id", body.ids.slice(0, 500));
    ({ data: items, error } = await legacy);
  }
  if (error) return json({ error: "list_failed" }, 500);
  let online = 0, offline = 0;
  const results: Record<string, unknown>[] = [];
  const deadline = Date.now() + BATCH_DEADLINE_MS;
  const list = items ?? [];
  for (let i = 0; i < list.length; i += CONCURRENCY) {
    if (Date.now() > deadline) break; // parcial: resto fica p/ próxima rodada
    await Promise.all(list.slice(i, i + CONCURRENCY).map(async (m) => {
      const started = Date.now();
      const p = await probe(m.url);
      const status = p.ok ? "online" : "offline";
      const latency = Date.now() - started;
      if (status === "online") online++; else offline++;
      await admin.from("materials").update({ availability: status,
        last_checked_at: new Date().toISOString(), check_error: p.err || null,
        updated_at: new Date().toISOString() }).eq("id", m.id);
      await admin.from("channel_health_checks").insert({ material_id: m.id,
        status, http_status: p.http || null, latency_ms: latency, error: p.err || null });
      results.push({ id: m.id, name: m.name, status, http_status: p.http, latency_ms: latency });
    }));
  }
  return json({ ok: true, checked: results.length, online, offline,
    partial: results.length < list.length,
    remaining: list.length - results.length, results });
});
