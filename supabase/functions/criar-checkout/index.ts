import { createClient } from "jsr:@supabase/supabase-js@2";
import { PLANS, cors, json } from "../_shared/plans.ts";
import { paymentsMode, mpErrorInfo, cleanMpToken, payerEmailForMode,
  buildPixOrderPayload, extractPixOrder } from "../_shared/payments.ts";

// Checkout premium: Pix no próprio site (QR + copia e cola) ou cartão via
// página segura do Mercado Pago. Preço vem do mapa travado, nunca do navegador.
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
  const { plan_id, ref_code, method } = await req.json().catch(() => ({}));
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

  const publicUrl = Deno.env.get("PUBLIC_URL")!;
  const r = await fetch("https://api.mercadopago.com/checkout/preferences", {
    method: "POST", headers,
    body: JSON.stringify({
      items: [{ title: `MaxFlix TV ${plan.name}`, quantity: 1,
        unit_price: plan.price_cents / 100, currency_id: "BRL" }],
      payer: { email: payerEmail },
      external_reference: order.id,
      notification_url: notificationUrl,
      back_urls: { success: `${publicUrl}#/cliente?pagamento=retorno`,
        pending: `${publicUrl}#/cliente?pagamento=pendente`,
        failure: `${publicUrl}#/checkout?plano=${plan_id}&pagamento=falhou` },
      auto_return: "approved",
      expires: true, expiration_date_to: expiresAt.toISOString(),
      payment_methods: { excluded_payment_types: [{ id: "ticket" }, { id: "atm" }] },
    }),
  });
  const pref = await r.json().catch(() => ({}));
  const init = gate.mode === "sandbox" && pref.sandbox_init_point
    ? String(pref.sandbox_init_point) : String(pref.init_point ?? "");
  let ok = false; try { const u = new URL(init);
    ok = u.protocol === "https:" && /(^|\.)mercadopago\.com(\.br)?$/i.test(u.hostname); } catch { /* */ }
  if (!r.ok || !ok) {
    const e = mpErrorInfo(pref, r.status);
    console.error("mp cartao falhou", JSON.stringify({ order_id: order.id, ...e }));
    await admin.from("orders").update({ state: "rejected",
      provider_status: String(e.status || "error"),
      status_detail: e.detail || "preference_create_failed" }).eq("id", order.id);
    return json({ error: "mercado_pago_error", mp_status: e.status,
      mp_code: e.code, mp_message: e.message }, 502);
  }
  await admin.from("orders").update({ provider_preference_id: pref.id }).eq("id", order.id);
  return json({ method: "card", checkout_url: init, order_id: order.id, mode: gate.mode });
});
