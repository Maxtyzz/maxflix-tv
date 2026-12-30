// MAXFLIX TV — Edge Function `mp-webhook` em arquivo único auto-contido.
// Gerado de supabase/functions/mp-webhook/index.ts + _shared embutido (sem imports relativos).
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
// ---- embutido: _shared/payments.ts ----
// Lógica pura de pagamentos Mercado Pago (testável sem rede/banco).
// Preço sempre do mapa travado; navegador nunca define valor.

type OrderState = "pending" | "processing" | "paid" | "rejected" |
  "cancelled" | "expired" | "refunded" | "contested";

// Status Mercado Pago -> estado interno do pedido.
function mapStatus(mpStatus: string, statusDetail = ""): OrderState {
  switch (String(mpStatus || "").toLowerCase()) {
    case "approved": return "paid";
    case "pending": return "pending";
    case "in_process": case "in_mediation": case "authorized": return "processing";
    case "rejected": return "rejected";
    case "cancelled":
      return /expir/i.test(statusDetail) ? "expired" : "cancelled";
    case "refunded": return "refunded";
    case "charged_back": return "contested";
    // Orders API (Checkout Transparente): status próprios.
    case "processed":
      return /accredited|approved/i.test(statusDetail) ? "paid" : "processing";
    case "action_required": case "created": return "pending";
    case "failed": return "rejected";
    case "expired": return "expired";
    default: return "pending";
  }
}

interface PayLike {
  id?: unknown; status?: string; status_detail?: string;
  transaction_amount?: number; currency_id?: string;
  external_reference?: string; collector_id?: unknown;
  payment_method_id?: string; payment_type_id?: string;
  fee_details?: Array<{ amount?: number }>;
  transaction_details?: { net_received_amount?: number };
  date_last_updated?: string;
}
interface OrderLike {
  id: string; user_id: string; plan_id: string;
  expected_cents: number; currency?: string; state: string;
  provider_payment_id?: string | null; applied_at?: string | null;
  reseller_id?: string | null; ref_code?: string | null;
}

// Valida valor/moeda/plano/referência/conta recebedora. Retorna motivo ou "".
function validatePayment(pay: PayLike, order: OrderLike, collectorId = ""): string {
  const plan = PLANS[order.plan_id];
  if (!plan) return "invalid_plan";
  if (String(pay.external_reference ?? "") !== order.id) return "reference_mismatch";
  if (Math.round(Number(pay.transaction_amount) * 100) !== order.expected_cents)
    return "amount_mismatch";
  // Direto cobra a base exata. Via revendedor cobra o preço livre que ele
  // definiu (gravado no pedido pelo servidor): acima da base, até o teto.
  if (order.reseller_id) {
    if (!validResellerPrice(plan, order.expected_cents))
      return "plan_price_mismatch";
  } else if (order.expected_cents !== plan.price_cents)
    return "plan_price_mismatch";
  if (pay.currency_id !== "BRL" || (order.currency && order.currency !== "BRL"))
    return "currency_mismatch";
  if (collectorId && String(pay.collector_id ?? "") !== String(collectorId))
    return "collector_mismatch";
  return "";
}

function computeFees(pay: PayLike, amountCents: number) {
  const fees = (pay.fee_details ?? [])
    .reduce((s, f) => s + Math.round(Number(f.amount || 0) * 100), 0);
  const netFromMp = pay.transaction_details?.net_received_amount;
  const net = netFromMp != null
    ? Math.round(Number(netFromMp) * 100)
    : amountCents - fees;
  return { fee_cents: Math.max(0, fees), net_cents: net };
}

// Renovação antecipada soma ao vencimento futuro; vencida conta da confirmação.
function renewalExpiry(currentExpiresAt: string | null | undefined,
  months: number, now = new Date()): Date {
  const cur = currentExpiresAt ? new Date(currentExpiresAt) : null;
  const base = cur && cur > now ? cur : now;
  return addMonths(base, months);
}

type Decision =
  | { action: "activate"; state: "paid" }
  | { action: "revoke"; state: "refunded" | "contested" }
  | { action: "update"; state: OrderState }
  | { action: "ignore"; state: OrderState; reason: string };

// Decide a transição sem tocar no banco. Idempotência: pedido já pago e
// aplicado nunca ativa de novo (notificação duplicada não prolonga).
function decideTransition(order: OrderLike, pay: PayLike,
  collectorId = ""): Decision {
  const state = mapStatus(pay.status ?? "", pay.status_detail ?? "");
  const invalid = validatePayment(pay, order, collectorId);
  if (invalid) return { action: "ignore", state, reason: invalid };
  if (state === "paid") {
    if (order.state === "paid" && order.applied_at)
      return { action: "ignore", state, reason: "duplicate_approved" };
    if (["refunded", "contested"].includes(order.state))
      return { action: "ignore", state, reason: "already_refunded" };
    return { action: "activate", state };
  }
  if (state === "refunded" || state === "contested") {
    if (order.state === state)
      return { action: "ignore", state, reason: "duplicate_refund" };
    return { action: "revoke", state };
  }
  // Estados finais não voltam para pendente/recusado por notificação atrasada.
  if (order.state === "paid" && order.applied_at)
    return { action: "ignore", state, reason: "already_paid" };
  return { action: "update", state };
}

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

// Manifest da assinatura do webhook (documentação Mercado Pago).
function signatureManifest(dataId: string, requestId: string, ts: string) {
  let m = `id:${dataId.toLowerCase()};`;
  if (requestId) m += `request-id:${requestId};`;
  return m + `ts:${ts};`;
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

// ---- Orders API (Checkout Transparente) ----
// Token APP_USR de app Checkout Transparente só cria cobrança em
// POST /v1/orders; em /v1/payments o MP responde 401 [7]
// "Unauthorized use of live credentials". Pix vai por Orders; cartão
// segue preference (Checkout Pro) até migração própria.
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

// Converte uma order da Orders API no formato PayLike que decideTransition
// já valida (valor/moeda/referência/conta). id = ORD... (guardado em
// provider_payment_id; status/webhook reconsultam /v1/orders/{id}).
function normalizeMpOrder(body: any): PayLike {
  const pay = body?.transactions?.payments?.[0] ?? {};
  const status = String(body?.status ?? pay?.status ?? "").toLowerCase();
  const detail = String(body?.status_detail ?? pay?.status_detail ?? "");
  const mapped = status === "processed" && /accredited|approved/i.test(detail)
    ? "approved"
    : status === "action_required" || status === "created" ? "pending"
    : status === "failed" ? "rejected"
    : status;
  return {
    id: String(body?.id ?? ""),
    status: mapped,
    status_detail: detail,
    transaction_amount: Number(body?.total_amount ?? pay?.amount),
    currency_id: body?.currency_id ??
      (String(body?.country_code ?? "BRA") === "BRA" ? "BRL" : String(body?.country_code)),
    external_reference: String(body?.external_reference ?? ""),
    collector_id: body?.user_id ?? body?.collector_id,
    payment_method_id: pay?.payment_method?.id ?? "pix",
    payment_type_id: pay?.payment_method?.type ?? "bank_transfer",
    fee_details: Array.isArray(pay?.fee_details) ? pay.fee_details : undefined,
    date_last_updated: body?.last_updated_date ?? body?.date_last_updated,
  };
}

function isMpOrderId(id: unknown): boolean {
  return /^ORD/i.test(String(id ?? ""));
}
// ---- embutido: _shared/apply-payment.ts ----
// Aplica um pagamento Mercado Pago já consultado na API ao banco.
// Usado pelo webhook e pela consulta de status (polling do checkout Pix).
// Nunca libera por retorno do navegador: só por pagamento validado aqui.


// deno-lint-ignore no-explicit-any
type Admin = any;

async function applyPayment(admin: Admin, pay: PayLike) {
  const paymentId = String(pay.id ?? "");
  const { data: order } = await admin.from("orders").select("*")
    .eq("id", String(pay.external_reference ?? "")).maybeSingle();
  if (!order) return { ok: true, ignored: "unknown_order" };
  const decision = decideTransition(order, pay, Deno.env.get("MP_COLLECTOR_ID") ?? "");
  const state = mapStatus(pay.status ?? "", pay.status_detail ?? "");
  const { fee_cents, net_cents } = computeFees(pay, order.expected_cents);
  const patch = {
    provider_payment_id: paymentId || order.provider_payment_id,
    provider_status: pay.status ?? null,
    status_detail: pay.status_detail ?? null,
    payment_method: pay.payment_method_id ?? pay.payment_type_id ?? null,
    fee_cents, net_cents, updated_at: new Date().toISOString(),
  };
  if (decision.action === "ignore") {
    // Registra o status observado sem mexer em acesso já aplicado.
    await admin.from("orders").update(patch).eq("id", order.id);
    return { ok: true, ignored: decision.reason, state: order.state, order_id: order.id };
  }
  if (decision.action === "update") {
    await admin.from("orders").update({ ...patch, state: decision.state }).eq("id", order.id);
    return { ok: true, state: decision.state, order_id: order.id };
  }
  if (decision.action === "activate") {
    const plan = PLANS[order.plan_id];
    // Trava atômica anti-duplicidade: só quem virar pending->paid ativa.
    const { data: claimed } = await admin.from("orders")
      .update({ ...patch, state: "paid", applied_at: new Date().toISOString() })
      .eq("id", order.id).neq("state", "paid").is("applied_at", null)
      .select("id").maybeSingle();
    if (!claimed) return { ok: true, ignored: "duplicate_approved", state: "paid", order_id: order.id };
    const { data: sub } = await admin.from("subscriptions").select("*")
      .eq("user_id", order.user_id).maybeSingle();
    // Conta admin vitalícia é independente: pagamento não encurta nem apaga.
    const { data: prof } = await admin.from("profiles").select("name,role")
      .eq("id", order.user_id).maybeSingle();
    const isAdmin = prof?.role === "admin";
    const expires = renewalExpiry(sub?.expires_at, plan.duration_months);
    if (!isAdmin) {
      await admin.from("subscriptions").upsert({
        user_id: order.user_id, plan_id: order.plan_id, status: "active",
        starts_at: sub?.starts_at ?? new Date().toISOString(),
        expires_at: expires.toISOString(), canceled_at: null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
    }
    // Divisão 40/60: revendedor fica com 40% do preço que ele definiu e
    // o dono com 60%. O pedido só nasceu com reseller_id se ele estava
    // aprovado no checkout, então a divisão é honrada mesmo se o cadastro
    // mudar depois. Repasse manual no Pix, último dia do mês: "pending".
    const commission = order.reseller_id
      ? splitResellerSale(order.expected_cents).commission_cents : 0;
    const percent = commission ? RESELLER_PERCENT : 0;
    const { data: authUser } = await admin.auth.admin.getUserById(order.user_id);
    await admin.from("purchases").upsert({
      order_id: order.id, user_id: order.user_id,
      customer_name: prof?.name ?? "", customer_email: authUser?.user?.email ?? "",
      plan_id: order.plan_id, amount_cents: order.expected_cents,
      fee_cents, net_cents, payment_method: patch.payment_method,
      provider_status: pay.status ?? "approved",
      reseller_id: commission ? order.reseller_id : null, ref_code: order.ref_code,
      reseller_percent: percent, commission_cents: commission,
      owner_cents: order.expected_cents - commission, status: "paid",
      commission_status: commission ? "pending" : "none",
      paid_at: new Date().toISOString(),
    }, { onConflict: "order_id" });
    // Conversão do teste grátis (atribuição revendedor já veio no ref do pedido)
    await admin.from("free_trials").update({
      status: "converted", converted_order_id: order.id,
      converted_at: new Date().toISOString(),
    }).eq("user_id", order.user_id).neq("status", "converted")
      .then(() => {}, () => {});
    await admin.from("audit_log").insert({
      actor_id: null, target_user_id: order.user_id, action: "payment_approved",
      detail: { order_id: order.id, plan_id: order.plan_id, amount_cents: order.expected_cents,
        fee_cents, net_cents, expires_at: isAdmin ? null : expires.toISOString() },
    }).then(() => {}, () => {});
    return { ok: true, state: "paid", order_id: order.id,
      expires_at: isAdmin ? sub?.expires_at ?? null : expires.toISOString() };
  }
  // revoke: estorno/contestação
  await admin.from("orders").update({ ...patch, state: decision.state }).eq("id", order.id);
  await admin.from("purchases").update({
    status: "refunded", provider_status: pay.status ?? decision.state,
    refunded_at: new Date().toISOString(), commission_status: "void",
  }).eq("order_id", order.id).neq("commission_status", "paid");
  const { data: prof } = await admin.from("profiles").select("role")
    .eq("id", order.user_id).maybeSingle();
  if (prof?.role !== "admin") {
    const { data: later } = await admin.from("orders").select("id")
      .eq("user_id", order.user_id).eq("state", "paid").neq("id", order.id).limit(1);
    if (!later?.length) await admin.from("subscriptions")
      .update({ status: "inactive", updated_at: new Date().toISOString() })
      .eq("user_id", order.user_id);
  }
  await admin.from("audit_log").insert({
    actor_id: null, target_user_id: order.user_id,
    action: decision.state === "contested" ? "payment_contested" : "payment_refunded",
    detail: { order_id: order.id },
  }).then(() => {}, () => {});
  return { ok: true, state: decision.state, order_id: order.id };
}

// Consulta na API: ORD... é Orders API (Pix), resto é Payments (cartão/legado).
async function fetchMpPayment(paymentId: string) {
  const token = cleanMpToken(Deno.env.get("MP_ACCESS_TOKEN"));
  if (!token) return null;
  const isOrder = isMpOrderId(paymentId);
  const url = isOrder
    ? `https://api.mercadopago.com/v1/orders/${encodeURIComponent(paymentId)}`
    : `https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const body = await r.json();
  return isOrder ? normalizeMpOrder(body) : body;
}
// ---- mp-webhook/index.ts ----
// Webhook Mercado Pago: confere assinatura HMAC, consulta na API (nunca
// confia no corpo), valida valor/moeda/referência/conta e aplica a transição.
// Aceita tópico payment (cartão/legado, data.id numérico) e order/Order
// (Pix Orders API, data.id ORD...; configurar na aplicação nova e trocar
// MP_WEBHOOK_SECRET se a assinatura dela for outra). Idempotente.
async function verifySignature(req: Request, dataId: string): Promise<boolean> {
  const secret = Deno.env.get("MP_WEBHOOK_SECRET") ?? "";
  const signature = req.headers.get("x-signature") ?? "";
  const requestId = req.headers.get("x-request-id") ?? "";
  if (!secret || !signature || !dataId) return false;
  const parts = Object.fromEntries(signature.split(",").map((p) => {
    const i = p.indexOf("="); return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  }));
  if (!parts.ts || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.ts)) > 900) return false;
  const manifest = signatureManifest(dataId, requestId, parts.ts);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(manifest));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== parts.v1.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ parts.v1.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const body = await req.json().catch(() => ({}));
  const paymentId = String(body?.data?.id ?? new URL(req.url).searchParams.get("data.id") ?? "");
  if (!paymentId || !(await verifySignature(req, paymentId)))
    return json({ error: "bad_signature" }, 401);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const pay = await fetchMpPayment(paymentId);
  if (!pay) return json({ error: "mp_lookup_failed" }, 502);
  // Idempotência por evento: mesmo pagamento+status+atualização só processa 1x.
  const eventId = `${paymentId}:${pay.status}:${pay.date_last_updated ?? body?.action ?? ""}`;
  const { error: dup } = await admin.from("provider_events")
    .insert({ event_id: eventId, status: pay.status, payload: { type: body?.type ?? null } });
  if (dup) return json({ ok: true, duplicate: true });
  const result = await applyPayment(admin, pay);
  return json(result);
});
