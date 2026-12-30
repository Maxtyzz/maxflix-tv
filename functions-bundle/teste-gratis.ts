// MAXFLIX TV — Edge Function `teste-gratis` em arquivo único auto-contido.
// Gerado de supabase/functions/teste-gratis/index.ts + _shared embutido (sem imports relativos).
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
// ---- embutido: _shared/trial.ts ----
// Lógica pura do teste grátis (separado da demonstração de 60s).
const TRIAL_MINUTES_OPTIONS = [30, 60, 120, 360];
const TRIAL_DEFAULT_MINUTES = 60;

function normalizeTrialConfig(raw: unknown): { minutes: number; enabled: boolean } {
  let cfg: Record<string, unknown> = {};
  try { cfg = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown>) ?? {}; }
  catch { cfg = {}; }
  const minutes = TRIAL_MINUTES_OPTIONS.includes(Number(cfg.minutes))
    ? Number(cfg.minutes) : TRIAL_DEFAULT_MINUTES;
  return { minutes, enabled: cfg.enabled !== false };
}

type TrialStatus = "pending" | "active" | "expired" | "converted";
interface TrialLike {
  status: string; first_play_at?: string | null; expires_at?: string | null;
  duration_minutes: number;
}
// Contador só começa na primeira reprodução: pending sem expires_at.
function trialState(trial: TrialLike | null, now = new Date()) {
  if (!trial) return { status: "none" as const, remaining_seconds: 0 };
  if (trial.status === "converted")
    return { status: "converted" as const, remaining_seconds: 0 };
  if (!trial.first_play_at || !trial.expires_at)
    return { status: "pending" as const,
      remaining_seconds: trial.duration_minutes * 60 };
  const remaining = Math.max(0,
    Math.floor((new Date(trial.expires_at).getTime() - now.getTime()) / 1000));
  return { status: remaining > 0 ? "active" as const : "expired" as const,
    remaining_seconds: remaining };
}
function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(2, "0"), ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
// Avisos em 10min e 2min (uma vez cada, controle no cliente).
function trialWarning(remainingSeconds: number): "10min" | "2min" | null {
  if (remainingSeconds <= 120 && remainingSeconds > 0) return "2min";
  if (remainingSeconds <= 600 && remainingSeconds > 120) return "10min";
  return null;
}
// ---- teste-gratis/index.ts ----
// Teste grátis 1h (configurável): sessão no servidor, 1 por conta/e-mail,
// contador a partir da primeira reprodução. Separado da demo de 60s.
// Só canais demonstrativos autorizados são exibidos no cliente do teste.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "status");
  const { data: prof } = await admin.from("profiles").select("name,role")
    .eq("id", user.id).maybeSingle();
  const isAdmin = prof?.role === "admin";
  const { data: cfgRow } = await admin.from("settings").select("value")
    .eq("key", "trial_config").maybeSingle();
  const config = normalizeTrialConfig(cfgRow?.value);

  if (action === "config" || action === "metrics") {
    if (!isAdmin) return json({ error: "forbidden" }, 403);
    if (action === "config") {
      const minutes = Number(body.minutes);
      if (!TRIAL_MINUTES_OPTIONS.includes(minutes))
        return json({ error: "invalid_minutes" }, 400);
      const next = { minutes, enabled: body.enabled !== false };
      await admin.from("settings").upsert(
        { key: "trial_config", value: JSON.stringify(next) }, { onConflict: "key" });
      return json({ ok: true, config: next });
    }
    const { data: trials } = await admin.from("free_trials").select("*")
      .order("created_at", { ascending: false }).limit(500);
    const list = trials ?? [];
    const now = new Date();
    const stateOf = (t: never) => trialState(t, now).status;
    const converted = list.filter((t) => t.status === "converted").length;
    return json({ config, metrics: {
      total: list.length,
      pending: list.filter((t) => stateOf(t as never) === "pending").length,
      active: list.filter((t) => stateOf(t as never) === "active").length,
      expired: list.filter((t) => stateOf(t as never) === "expired").length,
      converted,
      conversion_percent: list.length ? Math.round(converted / list.length * 100) : 0,
      by_reseller: list.filter((t) => t.ref_code).length,
    }, trials: list.slice(0, 100) });
  }

  const email = String(user.email ?? "").toLowerCase();
  let { data: trial } = await admin.from("free_trials").select("*")
    .eq("user_id", user.id).maybeSingle();

  if (action === "start") {
    if (isAdmin) return json({ error: "admin_unlimited" }, 400);
    const { data: sub } = await admin.from("subscriptions").select("status,expires_at")
      .eq("user_id", user.id).maybeSingle();
    if (sub?.status === "active" && sub.expires_at && new Date(sub.expires_at) > new Date())
      return json({ error: "already_subscriber" }, 400);
    if (!config.enabled && !trial) return json({ error: "trial_disabled" }, 403);
    if (!trial) {
      const code = String(body.ref_code ?? "").toLowerCase().trim();
      let resellerId = null, ref = null;
      if (/^[a-z0-9-]{3,30}$/.test(code)) {
        const { data: r } = await admin.from("resellers").select("id,user_id")
          .eq("code", code).eq("status", "approved").maybeSingle();
        if (r && r.user_id !== user.id) { resellerId = r.id; ref = code; }
      }
      const { data, error } = await admin.from("free_trials").insert({
        user_id: user.id, email, name: String(body.name ?? prof?.name ?? "").slice(0, 80),
        ref_code: ref, reseller_id: resellerId,
        duration_minutes: config.minutes,
        fingerprint_hash: String(body.fingerprint ?? "").slice(0, 128) || null,
      }).select().single();
      if (error) return json({ error: "trial_already_used" }, 409); // 1/conta e 1/e-mail
      trial = data;
    }
  }
  if (!trial) return json({ status: "none", config, eligible: config.enabled && !isAdmin });

  if (action === "begin") {
    // Primeira reprodução: grava início/fim no servidor uma única vez.
    if (!trial.first_play_at) {
      const now = new Date();
      const expires = new Date(now.getTime() + trial.duration_minutes * 60 * 1000);
      const { data } = await admin.from("free_trials").update({
        status: "active", first_play_at: now.toISOString(),
        expires_at: expires.toISOString(),
      }).eq("id", trial.id).is("first_play_at", null).select().maybeSingle();
      if (data) trial = data;
      else ({ data: trial } = await admin.from("free_trials").select("*")
        .eq("id", trial.id).single());
    }
  }
  const state = trialState(trial);
  if (state.status === "expired" && trial.status === "active")
    await admin.from("free_trials").update({ status: "expired" }).eq("id", trial.id);
  return json({ status: state.status, remaining_seconds: state.remaining_seconds,
    duration_minutes: trial.duration_minutes, expires_at: trial.expires_at,
    first_play_at: trial.first_play_at, ref_code: trial.ref_code, config });
});
