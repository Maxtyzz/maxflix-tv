import { createClient } from "jsr:@supabase/supabase-js@2";
import { json } from "../_shared/plans.ts";
import { signatureManifest } from "../_shared/payments.ts";
import { applyPayment, fetchMpPayment } from "../_shared/apply-payment.ts";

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
