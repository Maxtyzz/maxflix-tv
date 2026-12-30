// Aplica um pagamento Mercado Pago já consultado na API ao banco.
// Usado pelo webhook e pela consulta de status (polling do checkout Pix).
// Nunca libera por retorno do navegador: só por pagamento validado aqui.
import { PLANS } from "./plans.ts";
import { decideTransition, computeFees, renewalExpiry, mapStatus,
  normalizeMpOrder, isMpOrderId, cleanMpToken, type PayLike } from "./payments.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

export async function applyPayment(admin: Admin, pay: PayLike) {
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
    // Lucro do revendedor = preço de revenda cobrado - preço base do dono.
    // O pedido só nasceu com reseller_id se ele estava aprovado no checkout,
    // então o lucro é honrado mesmo se o cadastro mudar depois. Repasse é
    // manual no Pix cadastrado: nasce "pending", admin marca pago ao pagar.
    const commission = order.reseller_id
      ? Math.max(0, order.expected_cents - plan.price_cents) : 0;
    const percent = commission && order.expected_cents
      ? Math.round(commission * 100 / order.expected_cents) : 0;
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
export async function fetchMpPayment(paymentId: string) {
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
