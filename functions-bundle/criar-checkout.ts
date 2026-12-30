import { createClient } from "jsr:@supabase/supabase-js@2";
// Bundle gerado: plans + payments + criar-checkout
// Planos travados no servidor. Nunca confiar em preço vindo do navegador.
const PLANS: Record<string, { name: string; price_cents: number; duration_months: number }> = {
  mensal: { name: "Mensal", price_cents: 999, duration_months: 1 },
  trimestral: { name: "Trimestral", price_cents: 2690, duration_months: 3 },
  semestral: { name: "Semestral", price_cents: 4990, duration_months: 6 },
  anual: { name: "Anual", price_cents: 8990, duration_months: 12 },
};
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
  if (order.expected_cents !== plan.price_cents) return "plan_price_mismatch";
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

function buildCardOrderPayload(opts:{orderId:string;amountCents:number;payerEmail?:string;description?:string;cardToken:string;paymentMethodId:string;installments?:number}) {
  const amount=centsToAmount(opts.amountCents);
  return {type:"online",processing_mode:"automatic",external_reference:opts.orderId,total_amount:amount,
    ...(opts.description?{description:opts.description}:{}),
    payer:opts.payerEmail?{email:opts.payerEmail}:{},
    transactions:{payments:[{amount,payment_method:{id:opts.paymentMethodId,type:"credit_card",token:opts.cardToken,installments:Math.min(12,Math.max(1,Number(opts.installments)||1))}}]}};
}
function extractCardOrder(body:any){const pay=body?.transactions?.payments?.[0]??{};return{providerOrderId:String(body?.id??""),status:String(body?.status??pay?.status??""),statusDetail:String(body?.status_detail??pay?.status_detail??"")};}

// ---- criar-checkout/index.ts ----
import { paymentsMode, mpErrorInfo, cleanMpToken, payerEmailForMode,
  buildPixOrderPayload, extractPixOrder, buildCardOrderPayload, extractCardOrder } from "../_shared/payments.ts";

// Checkout premium: Pix no próprio site (QR + copia e cola) ou cartão tokenizado no navegador via SDK MP. Preço vem do mapa travado, nunca do navegador.
// Cobrança real bloqueada até sandbox validado + MP_LIVE_APPROVED=true.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const token = cleanMpToken(Deno.env.get("MP_ACCESS_TOKEN"));
  const gate = paymentsMode(token, Deno.env.get("MP_MODE") ?? "",
    Deno.env.get("MP_LIVE_APPROVED") ?? "");
  if (!gate.allowed) return json({ error: gate.reason, mode: gate.mode }, 503);
  const auth = req.headers.get("Authorization") ?? "";
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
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
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let resellerId = null, ref = null;
  const code = String(ref_code ?? "").toLowerCase().trim();
  if (/^[a-z0-9-]{3,30}$/.test(code)) {
    const { data: r } = await admin.from("resellers").select("id,user_id")
      .eq("code", code).eq("status", "approved").maybeSingle();
    if (r && r.user_id !== user.id) { resellerId = r.id; ref = code; }
  }
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const { data: order, error } = await admin.from("orders").insert({
    user_id: user.id, plan_id, expected_cents: plan.price_cents, currency: "BRL",
    reseller_id: resellerId, ref_code: ref, payment_method: payMethod,
    payer_email: user.email ?? null, expires_at: expiresAt.toISOString(),
  }).select().single();
  if (error) return json({ error: "order_failed" }, 500);
  const notificationUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/mp-webhook`;
  const headers = { Authorization: `Bearer ${token}`,
    "Content-Type": "application/json", "X-Idempotency-Key": order.id };

  if (payMethod === "pix") {
    // Orders API: token de app Checkout Transparente não cria em
    // /v1/payments (401 live credentials). Webhook é o da aplicação
    // (tópico Order), sem notification_url por cobrança.
    const r = await fetch("https://api.mercadopago.com/v1/orders", {
      method: "POST", headers,
      body: JSON.stringify(buildPixOrderPayload({
        orderId: order.id, amountCents: plan.price_cents,
        payerEmail, mode: gate.mode,
        description: `MaxFlix TV ${plan.name}`,
      })),
    });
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
      amount_cents: plan.price_cents, mode: gate.mode });
  }

  const cardToken = String(card_token ?? "").trim();
  const paymentMethodId = String(payment_method_id ?? "").trim().toLowerCase();
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(cardToken) || !/^[a-z0-9_-]{2,30}$/.test(paymentMethodId)) {
    await admin.from("orders").update({ state: "rejected", status_detail: "card_token_missing" }).eq("id", order.id);
    return json({ error: "card_token_missing" }, 400);
  }
  const r = await fetch("https://api.mercadopago.com/v1/orders", {
    method: "POST", headers,
    body: JSON.stringify(buildCardOrderPayload({ orderId: order.id,
      amountCents: plan.price_cents, payerEmail, description: `MaxFlix TV ${plan.name}`,
      cardToken, paymentMethodId, installments })),
  });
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
    status_detail: tx.statusDetail, mode: gate.mode });
});
