// MAXFLIX TV — Edge Function `admin-financeiro` em arquivo único auto-contido.
// Gerado de supabase/functions/admin-financeiro/index.ts + _shared embutido (sem imports relativos).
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
// ---- admin-financeiro/index.ts ----
// Painel financeiro admin: indicadores reais + ajuste de acesso com auditoria.
// Só admin; escrita via service_role depois de conferir o papel no banco.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: prof } = await admin.from("profiles").select("role")
    .eq("id", user.id).maybeSingle();
  if (prof?.role !== "admin") return json({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({}));

  if (body.action === "adjust") {
    const email = String(body.email ?? "").trim().toLowerCase();
    const days = Math.trunc(Number(body.days));
    const reason = String(body.reason ?? "").trim().slice(0, 300);
    if (!email || !Number.isFinite(days) || days === 0 || Math.abs(days) > 3650 || !reason)
      return json({ error: "invalid_adjust" }, 400);
    const { data: target } = await admin.rpc("admin_user_by_email", { p_email: email });
    const row = Array.isArray(target) ? target[0] : target;
    if (!row?.id) return json({ error: "user_not_found" }, 404);
    const { data: tprof } = await admin.from("profiles").select("role")
      .eq("id", row.id).maybeSingle();
    if (tprof?.role === "admin") return json({ error: "admin_lifetime_untouched" }, 400);
    const { data: sub } = await admin.from("subscriptions").select("*")
      .eq("user_id", row.id).maybeSingle();
    const now = new Date();
    const base = sub?.expires_at && new Date(sub.expires_at) > now
      ? new Date(sub.expires_at) : now;
    const expires = new Date(base.getTime() + days * 864e5);
    const active = expires > now;
    await admin.from("subscriptions").upsert({
      user_id: row.id, plan_id: sub?.plan_id ?? "mensal",
      status: active ? "active" : "inactive",
      starts_at: sub?.starts_at ?? now.toISOString(),
      expires_at: expires.toISOString(), updated_at: now.toISOString(),
    }, { onConflict: "user_id" });
    await admin.from("audit_log").insert({
      actor_id: user.id, target_user_id: row.id, action: "admin_adjust_access",
      detail: { email, days, reason, expires_at: expires.toISOString() },
    });
    return json({ ok: true, email, expires_at: expires.toISOString(), active });
  }

  const since = body.since ? new Date(body.since) : new Date(Date.now() - 30 * 864e5);
  const until = body.until ? new Date(body.until) : new Date();
  const [subs, orders, purchases, audit] = await Promise.all([
    admin.from("subscriptions").select("user_id,plan_id,status,starts_at,expires_at,created_at"),
    admin.from("orders").select("*").gte("created_at", since.toISOString())
      .lte("created_at", until.toISOString()).order("created_at", { ascending: false }).limit(500),
    admin.from("purchases").select("*").gte("paid_at", since.toISOString())
      .lte("paid_at", until.toISOString()).order("paid_at", { ascending: false }).limit(500),
    admin.from("audit_log").select("*").order("created_at", { ascending: false }).limit(50),
  ]);
  const now = new Date();
  const allSubs = subs.data ?? [], allOrders = orders.data ?? [], allPurch = purchases.data ?? [];
  const paid = allPurch.filter((p) => p.status === "paid");
  const byPlan: Record<string, { sales: number; gross_cents: number }> = {};
  for (const id of Object.keys(PLANS)) byPlan[id] = { sales: 0, gross_cents: 0 };
  for (const p of paid) if (byPlan[p.plan_id]) {
    byPlan[p.plan_id].sales++; byPlan[p.plan_id].gross_cents += p.amount_cents;
  }
  return json({
    since: since.toISOString(), until: until.toISOString(),
    kpis: {
      active_subscribers: allSubs.filter((s) => s.status === "active"
        && s.expires_at && new Date(s.expires_at) > now).length,
      new_subscribers: allSubs.filter((s) => s.created_at
        && new Date(s.created_at) >= since).length,
      expired: allSubs.filter((s) => !s.expires_at || new Date(s.expires_at) <= now).length,
      pending_payments: allOrders.filter((o) =>
        ["pending", "processing"].includes(o.state)).length,
      approved_payments: paid.length,
      gross_cents: paid.reduce((s, p) => s + p.amount_cents, 0),
      fee_cents: paid.reduce((s, p) => s + (p.fee_cents ?? 0), 0),
      net_cents: paid.reduce((s, p) => s + (p.net_cents ?? p.amount_cents), 0),
      commission_cents: paid.reduce((s, p) => s + (p.commission_cents ?? 0), 0),
      commission_pending_cents: paid.filter((p) => p.commission_status === "pending")
        .reduce((s, p) => s + (p.commission_cents ?? 0), 0),
    },
    by_plan: byPlan, orders: allOrders, purchases: allPurch, audit: audit.data ?? [],
  });
});
