import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";
import { applyPayment, fetchMpPayment } from "../_shared/apply-payment.ts";

// Status do pedido para o checkout (polling Pix) e retorno do cartão.
// Se ainda pendente, reconsulta o Mercado Pago e aplica a transição validada.
// Liberar acesso só acontece em applyPayment, nunca pelo retorno do navegador.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);
  const { order_id } = await req.json().catch(() => ({}));
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: order } = await admin.from("orders").select("*")
    .eq("id", String(order_id ?? "")).maybeSingle();
  if (!order) return json({ error: "not_found" }, 404);
  const { data: prof } = await admin.from("profiles").select("role")
    .eq("id", user.id).maybeSingle();
  if (order.user_id !== user.id && prof?.role !== "admin")
    return json({ error: "forbidden" }, 403);
  let state = order.state;
  if (["pending", "processing"].includes(state) && order.provider_payment_id
      && Deno.env.get("MP_ACCESS_TOKEN")) {
    const pay = await fetchMpPayment(order.provider_payment_id);
    if (pay) state = (await applyPayment(admin, pay)).state ?? state;
  } else if (["pending", "processing"].includes(state)
      && order.expires_at && new Date(order.expires_at) < new Date()) {
    state = "expired";
    await admin.from("orders").update({ state }).eq("id", order.id);
  }
  const { data: sub } = await admin.from("subscriptions")
    .select("plan_id,status,starts_at,expires_at").eq("user_id", order.user_id).maybeSingle();
  return json({ order_id: order.id, state, plan_id: order.plan_id,
    amount_cents: order.expected_cents, subscription: sub });
});
