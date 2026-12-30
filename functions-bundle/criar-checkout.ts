// MAXFLIX TV — criar-checkout (arquivo único, inline).
// SEM import remoto do GitHub e SEM import
// relativo de pasta compartilhada: planos, helpers de pagamento e handler
// vivem neste arquivo. Única dependência externa: jsr:@supabase/supabase-js@2,
// resolvida pelo próprio Supabase. Mercado Pago via fetch direto na REST
// (Orders API POST /v1/orders), sem SDK. Token só de
// Deno.env.get("MP_ACCESS_TOKEN") — nunca no código, nunca no navegador.
// Deploy: colar este arquivo inteiro no editor da função criar-checkout
// (Verify JWT ON) ou `supabase functions deploy criar-checkout`.
import { createClient } from "jsr:@supabase/supabase-js@2";

// ---- planos travados + CORS + json (planos) ----
// Planos travados no servidor. Nunca confiar em preço vindo do navegador.
// price_cents = base (venda direta). Revendedor aprovado define o próprio
// preço por plano no painel (acima da base; reseller_price_cents é o
// sugerido). Venda pelo link dele divide 40% revendedor / 60% dono;
// comissão nasce pendente, repasse Pix todo último dia do mês.
const PLANS: Record<string, { name: string; price_cents: number;
  reseller_price_cents: number; duration_months: number }> = {
  mensal: { name: "Mensal", price_cents: 999, reseller_price_cents: 1899, duration_months: 1 },
  trimestral: { name: "Trimestral", price_cents: 2690, reseller_price_cents: 4999, duration_months: 3 },
  semestral: { name: "Semestral", price_cents: 4990, reseller_price_cents: 8999, duration_months: 6 },
  anual: { name: "Anual", price_cents: 8990, reseller_price_cents: 15999, duration_months: 12 },
};
const MAX_RESELLER_PRICE_CENTS = 99900;
const validResellerPrice = (plan: { price_cents: number }, cents: unknown) => {
  const c = Number(cents);
  return Number.isInteger(c) && c > plan.price_cents && c <= MAX_RESELLER_PRICE_CENTS;
};
const resellerCommission = (amountCents: number) => Math.round(amountCents * 40 / 100);
const cors = {
  "Access-Control-Allow-Origin": (((globalThis as any).Deno?.env.get("PUBLIC_URL") ?? "*").replace(/\/$/,"").replace(/(https?:\/\/[^/]+).*/,"$1")),
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ---- helpers Mercado Pago (pagamentos) ----
// Secret colado pode vir com aspas/espaços/quebras — token MP não tem nenhum.
function cleanMpToken(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, "")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "");
}
// Trava de produção: cobrança real só com MP_LIVE_APPROVED=true após sandbox.
// Token de teste (TEST-) é sempre sandbox.
function paymentsMode(token: string, envMode = "", liveApproved = ""):
  { mode: "sandbox" | "production"; allowed: boolean; reason: string } {
  if (!token) return { mode: "sandbox", allowed: false, reason: "payments_not_configured" };
  const sandbox = token.startsWith("TEST-") || envMode === "sandbox";
  if (sandbox) return { mode: "sandbox", allowed: true, reason: "" };
  if (liveApproved !== "true")
    return { mode: "production", allowed: false, reason: "live_not_approved" };
  return { mode: "production", allowed: true, reason: "" };
}
// Sandbox: pagador precisa ser o comprador de teste (MP_TEST_PAYER_EMAIL),
// nunca o e-mail real — senão o MP recusa (live credentials/policy).
// Produção: sempre o e-mail real do cliente; secret de teste é ignorado.
function payerEmailForMode(mode: string, userEmail: unknown,
  testPayerEmail: unknown): string | undefined {
  if (mode === "sandbox") {
    const t = String(testPayerEmail ?? "").replace(/\s+/g, "")
      .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "").toLowerCase();
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t)) return t;
  }
  const u = String(userEmail ?? "").trim();
  return u || undefined;
}
// Erro Mercado Pago sanitizado p/ log/order/cliente: só status HTTP, código e
// mensagem — nunca token, e-mail ou corpo cru da resposta.
function mpErrorInfo(body: any, httpStatus = 0) {
  const clean = (v: unknown) => String(v ?? "")
    .replace(/(TEST|APP_USR)-[A-Za-z0-9._-]+/g, "[token]")
    .replace(/Bearer\s+\S+/gi, "Bearer [token]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\s+/g, " ").trim().slice(0, 200);
  const cause = Array.isArray(body?.cause) ? body.cause[0] : null;
  const code = clean(cause?.code ?? body?.error ?? body?.status_detail ?? "").slice(0, 60);
  const message = clean(cause?.description ?? body?.message ?? "");
  const status = Number(body?.status) || httpStatus || 0;
  return { status, code, message,
    detail: [code, message].filter(Boolean).join(": ").slice(0, 240) };
}
function centsToAmount(cents: number): string {
  return (Math.round(cents) / 100).toFixed(2);
}
function buildPixOrderPayload(opts: {
  orderId: string; amountCents: number; payerEmail?: string;
  mode: string; description?: string;
}) {
  const amount = centsToAmount(opts.amountCents);
  const payer: Record<string, string> = {};
  if (opts.payerEmail) payer.email = opts.payerEmail;
  // Sandbox: APRO aprova sozinho e dispara webhook order.processed.
  // Produção: nunca APRO — pagador real paga o QR de verdade.
  if (opts.mode === "sandbox") payer.first_name = "APRO";
  return {
    type: "online",
    external_reference: opts.orderId,
    total_amount: amount,
    ...(opts.description ? { description: opts.description } : {}),
    expiration_time: "PT30M",
    payer,
    transactions: { payments: [{
      amount,
      payment_method: { id: "pix", type: "bank_transfer" },
    }] },
  };
}
// Extrai QR/copia-e-cola da resposta da Orders API.
function extractPixOrder(body: any) {
  const pay = body?.transactions?.payments?.[0] ?? {};
  const pm = pay?.payment_method ?? {};
  return {
    providerOrderId: String(body?.id ?? ""),
    providerPaymentId: String(pay?.id ?? ""),
    status: String(body?.status ?? pay?.status ?? ""),
    statusDetail: String(body?.status_detail ?? pay?.status_detail ?? ""),
    qr_code: String(pm?.qr_code ?? ""),
    qr_code_base64: pm?.qr_code_base64 ? String(pm.qr_code_base64) : null,
    ticket_url: pm?.ticket_url ? String(pm.ticket_url) : null,
  };
}
function buildCardOrderPayload(opts:{orderId:string;amountCents:number;payerEmail?:string;description?:string;cardToken:string;paymentMethodId:string;installments?:number}) {
  const amount=centsToAmount(opts.amountCents);
  return {type:"online",processing_mode:"automatic",external_reference:opts.orderId,total_amount:amount,
    ...(opts.description?{description:opts.description}:{}),
    payer:opts.payerEmail?{email:opts.payerEmail}:{},
    transactions:{payments:[{amount,payment_method:{id:opts.paymentMethodId,type:"credit_card",token:opts.cardToken,installments:Math.min(12,Math.max(1,Number(opts.installments)||1))}}]}};
}
function extractCardOrder(body:any){const pay=body?.transactions?.payments?.[0]??{};return{providerOrderId:String(body?.id??""),status:String(body?.status??pay?.status??""),statusDetail:String(body?.status_detail??pay?.status_detail??"")};}

// ---- chaves Supabase (legadas ou novas sb_publishable_/sb_secret_) ----
function envKey(legacy: string, jsonName: string): string {
  const direct = Deno.env.get(legacy);
  if (direct) return direct;
  try {
    const dict = JSON.parse(Deno.env.get(jsonName) ?? "{}");
    return String(Object.values(dict)[0] ?? "");
  } catch { return ""; }
}
const anonKey = () => envKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
const serviceKey = () => envKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");

// ---- Mercado Pago REST direto (fetch, timeout, idempotência) ----
// X-Idempotency-Key = id do pedido interno: retry da mesma criação não
// duplica cobrança no MP. Retorna null se rede/timeout (sem resposta).
async function mpCreateOrder(headers: Record<string, string>,
  opts: { body: unknown }): Promise<Response | null> {
  try {
    return await fetch("https://api.mercadopago.com/v1/orders", {
      method: "POST", headers, body: JSON.stringify(opts.body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    console.error("mp orders unreachable", String((e as Error)?.name ?? e));
    return null;
  }
}

// ---- handler criar-checkout ----
// Pix no próprio site (QR + copia e cola) ou cartão tokenizado no
// navegador via SDK MP. Preço vem do mapa travado, nunca do navegador.
// Cobrança real bloqueada até sandbox validado + MP_LIVE_APPROVED=true.
async function handleCheckout(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const token = cleanMpToken(Deno.env.get("MP_ACCESS_TOKEN"));
  const gate = paymentsMode(token, Deno.env.get("MP_MODE") ?? "",
    Deno.env.get("MP_LIVE_APPROVED") ?? "");
  if (!gate.allowed) return json({ error: gate.reason, mode: gate.mode }, 503);
  const auth = req.headers.get("Authorization") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  if (!supabaseUrl || !anonKey() || !serviceKey())
    return json({ error: "supabase_not_configured" }, 503);
  const supa = createClient(supabaseUrl, anonKey(),
    { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);
  const payerEmail = payerEmailForMode(gate.mode, user.email,
    Deno.env.get("MP_TEST_PAYER_EMAIL"));
  const { plan_id, ref_code, method, card_token, payment_method_id, installments } = await req.json().catch(() => ({}));
  if (method === "card_config") {
    const publicKey = cleanMpToken(Deno.env.get("MP_PUBLIC_KEY"));
    if (!publicKey) return json({ error: "mp_public_key_missing" }, 503);
    return json({ public_key: publicKey, mode: gate.mode });
  }
  const plan = PLANS[String(plan_id)];
  if (!plan) return json({ error: "invalid_plan" }, 400);
  const payMethod = method === "pix" ? "pix" : "card";
  const admin = createClient(supabaseUrl, serviceKey());
  let resellerId: string | null = null, ref: string | null = null;
  let resellerCustomCents: unknown = null;
  const code = String(ref_code ?? "").toLowerCase().trim();
  if (/^[a-z0-9-]{3,30}$/.test(code)) {
    const { data: r } = await admin.from("resellers").select("id,user_id,prices")
      .eq("code", code).eq("status", "approved").maybeSingle();
    if (r && r.user_id !== user.id) { resellerId = r.id; ref = code;
      resellerCustomCents = r.prices?.[String(plan_id)]; }
  }
  // Via revendedor cobra o preço livre que ele definiu (banco, acima da
  // base); sem preço próprio válido, o sugerido. Direto, a base.
  const amountCents = !resellerId ? plan.price_cents
    : validResellerPrice(plan, resellerCustomCents)
      ? Number(resellerCustomCents) : plan.reseller_price_cents;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const { data: order, error } = await admin.from("orders").insert({
    user_id: user.id, plan_id, expected_cents: amountCents, currency: "BRL",
    reseller_id: resellerId, ref_code: ref, payment_method: payMethod,
    payer_email: user.email ?? null, expires_at: expiresAt.toISOString(),
  }).select().single();
  if (error) return json({ error: "order_failed" }, 500);
  const headers = { Authorization: `Bearer ${token}`,
    "Content-Type": "application/json", "X-Idempotency-Key": order.id };

  if (payMethod === "pix") {
    // Orders API: token de app Checkout Transparente não cria em
    // /v1/payments (401 live credentials). Webhook é o da aplicação
    // (tópico Order), sem notification_url por cobrança.
    const r = await mpCreateOrder(headers, {
      body: buildPixOrderPayload({
        orderId: order.id, amountCents,
        payerEmail, mode: gate.mode,
        description: `MaxFlix TV ${plan.name}`,
      }),
    });
    if (!r) { await admin.from("orders").update({ state: "rejected",
        status_detail: "mp_unreachable" }).eq("id", order.id);
      return json({ error: "mercado_pago_unreachable" }, 502); }
    const pay = await r.json().catch(() => ({}));
    const tx = extractPixOrder(pay);
    if (!r.ok || !tx.qr_code || !tx.providerOrderId) {
      const e = mpErrorInfo(pay, r.status);
      console.error("mp pix falhou", JSON.stringify({ order_id: order.id, ...e }));
      await admin.from("orders").update({ state: "rejected",
        provider_status: String(e.status || pay?.status || "error"),
        status_detail: e.detail || "pix_create_failed" }).eq("id", order.id);
      return json({ error: "mercado_pago_error", mp_status: e.status,
        mp_code: e.code, mp_message: e.message }, 502);
    }
    await admin.from("orders").update({
      provider_payment_id: tx.providerOrderId,
      provider_status: tx.status || "action_required",
      status_detail: tx.statusDetail || "waiting_transfer",
    }).eq("id", order.id);
    return json({ method: "pix", order_id: order.id, status: "pending",
      provider_status: tx.status, qr_code: tx.qr_code,
      qr_code_base64: tx.qr_code_base64, ticket_url: tx.ticket_url,
      expires_at: expiresAt.toISOString(),
      amount_cents: amountCents, base_cents: plan.price_cents,
      reseller_profit_cents: resellerId ? resellerCommission(amountCents) : 0, mode: gate.mode });
  }

  const cardToken = String(card_token ?? "").trim();
  const paymentMethodId = String(payment_method_id ?? "").trim().toLowerCase();
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(cardToken) || !/^[a-z0-9_-]{2,30}$/.test(paymentMethodId)) {
    await admin.from("orders").update({ state: "rejected", status_detail: "card_token_missing" }).eq("id", order.id);
    return json({ error: "card_token_missing" }, 400);
  }
  const r = await mpCreateOrder(headers, {
    body: buildCardOrderPayload({ orderId: order.id,
      amountCents, payerEmail, description: `MaxFlix TV ${plan.name}`,
      cardToken, paymentMethodId, installments }),
  });
  if (!r) { await admin.from("orders").update({ state: "rejected",
      status_detail: "mp_unreachable" }).eq("id", order.id);
    return json({ error: "mercado_pago_unreachable" }, 502); }
  const pay = await r.json().catch(() => ({}));
  const tx = extractCardOrder(pay);
  if (!r.ok || !tx.providerOrderId) {
    const e = mpErrorInfo(pay, r.status);
    console.error("mp cartao falhou", JSON.stringify({ order_id: order.id, ...e }));
    await admin.from("orders").update({ state: "rejected",
      provider_status: String(e.status || pay?.status || "error"),
      status_detail: e.detail || "card_create_failed" }).eq("id", order.id);
    return json({ error: "mercado_pago_error", mp_status: e.status,
      mp_code: e.code, mp_message: e.message }, 502);
  }
  await admin.from("orders").update({ provider_payment_id: tx.providerOrderId,
    provider_status: tx.status, status_detail: tx.statusDetail }).eq("id", order.id);
  return json({ method: "card", order_id: order.id, status: tx.status,
    status_detail: tx.statusDetail, amount_cents: amountCents,
    base_cents: plan.price_cents,
    reseller_profit_cents: resellerId ? resellerCommission(amountCents) : 0, mode: gate.mode });
}

Deno.serve(async (req) => {
  try {
    return await handleCheckout(req);
  } catch (e) {
    // Erro sanitizado: sem token/e-mail/corpo cru no log nem na resposta.
    console.error("criar-checkout falhou", String((e as Error)?.name ?? e));
    return json({ error: "internal_error" }, 500);
  }
});
