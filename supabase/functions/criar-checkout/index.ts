import { createClient } from "jsr:@supabase/supabase-js@2";
import { PLANS, cors, json } from "../_shared/plans.ts";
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
