// Testes sandbox da lógica de pagamentos (sem rede, sem produção).
// Rodar: node --test tests-pagamentos/
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLANS } from "../supabase/functions/_shared/plans.ts";
import { mapStatus, decideTransition, computeFees, renewalExpiry,
  paymentsMode, buildCardOrderPayload, extractCardOrder, signatureManifest, mpErrorInfo, cleanMpToken, payerEmailForMode } from "../supabase/functions/_shared/payments.ts";

const order = (state = "pending", extra = {}) => ({
  id: "ord-1", user_id: "u1", plan_id: "mensal", expected_cents: 999,
  currency: "BRL", state, applied_at: null, ...extra });
const pay = (status, extra = {}) => ({
  id: 123, status, transaction_amount: 9.99, currency_id: "BRL",
  external_reference: "ord-1", collector_id: 999, ...extra });

test("4 planos travados no backend", () => {
  assert.deepEqual(Object.values(PLANS).map(p => [p.price_cents, p.duration_months]),
    [[999, 1], [2690, 3], [4990, 6], [8990, 12]]);
});
test("cada plano aprova com seu valor exato", () => {
  for (const [id, p] of Object.entries(PLANS)) {
    const o = order("pending", { plan_id: id, expected_cents: p.price_cents });
    assert.equal(decideTransition(o, pay("approved",
      { transaction_amount: p.price_cents / 100 })).action, "activate", id);
  }
});
test("estados Mercado Pago mapeados", () => {
  assert.equal(mapStatus("pending"), "pending");
  assert.equal(mapStatus("in_process"), "processing");
  assert.equal(mapStatus("in_mediation"), "processing");
  assert.equal(mapStatus("approved"), "paid");
  assert.equal(mapStatus("rejected"), "rejected");
  assert.equal(mapStatus("cancelled"), "cancelled");
  assert.equal(mapStatus("cancelled", "expired"), "expired");
  assert.equal(mapStatus("refunded"), "refunded");
  assert.equal(mapStatus("charged_back"), "contested");
});
test("pendente/recusado/cancelado não liberam", () => {
  for (const st of ["pending", "in_process", "rejected", "cancelled"])
    assert.equal(decideTransition(order(), pay(st)).action, "update", st);
});
test("notificação duplicada de aprovado não prolonga", () => {
  const paid = order("paid", { applied_at: "2026-12-30T00:00:00Z" });
  const d = decideTransition(paid, pay("approved"));
  assert.equal(d.action, "ignore"); assert.equal(d.reason, "duplicate_approved");
});
test("valor/moeda/referência/conta divergentes ignorados", () => {
  assert.equal(decideTransition(order(), pay("approved",
    { transaction_amount: 1 })).reason, "amount_mismatch");
  assert.equal(decideTransition(order(), pay("approved",
    { currency_id: "USD" })).reason, "currency_mismatch");
  assert.equal(decideTransition(order(), pay("approved",
    { external_reference: "outro" })).reason, "reference_mismatch");
  assert.equal(decideTransition(order(), pay("approved"), "111").reason,
    "collector_mismatch");
  assert.equal(decideTransition(order(), pay("approved"), "999").action, "activate");
});
test("estorno e contestação revogam; duplicado ignora", () => {
  const paid = order("paid", { applied_at: "2026-12-30T00:00:00Z" });
  assert.equal(decideTransition(paid, pay("refunded")).action, "revoke");
  assert.equal(decideTransition(paid, pay("charged_back")).state, "contested");
  assert.equal(decideTransition(order("refunded"), pay("refunded")).action, "ignore");
});
test("renovação antecipada soma; vencida conta da confirmação", () => {
  const now = new Date("2026-12-30T00:00:00Z");
  assert.equal(renewalExpiry("2027-01-15T00:00:00Z", 1, now).toISOString(),
    "2027-02-15T00:00:00.000Z");
  assert.equal(renewalExpiry("2026-01-01T00:00:00Z", 3, now).toISOString(),
    "2027-03-30T00:00:00.000Z");
  assert.equal(renewalExpiry(null, 12, now).toISOString(), "2027-12-30T00:00:00.000Z");
});
test("taxas e líquido", () => {
  assert.deepEqual(computeFees({ fee_details: [{ amount: 0.49 }],
    transaction_details: { net_received_amount: 9.50 } }, 999),
    { fee_cents: 49, net_cents: 950 });
  assert.deepEqual(computeFees({}, 999), { fee_cents: 0, net_cents: 999 });
});
test("produção bloqueada sem aprovação; sandbox liberado", () => {
  assert.equal(paymentsMode("TEST-abc").allowed, true);
  assert.equal(paymentsMode("APP_USR-abc").allowed, false);
  assert.equal(paymentsMode("APP_USR-abc", "", "true").allowed, true);
  assert.equal(paymentsMode("").reason, "payments_not_configured");
});
test("token limpa aspas e espaços do secret colado", () => {
  assert.equal(cleanMpToken('  "TEST-abc123"  '), "TEST-abc123");
  assert.equal(cleanMpToken("'TEST-abc123'\n"), "TEST-abc123");
  assert.equal(cleanMpToken("`TEST-abc123`"), "TEST-abc123");
  assert.equal(cleanMpToken("“TEST-abc123”"), "TEST-abc123");
  assert.equal(cleanMpToken(" TEST-abc 123 "), "TEST-abc123");
  assert.equal(cleanMpToken("TEST-abc123"), "TEST-abc123");
  assert.equal(cleanMpToken(""), ""); assert.equal(cleanMpToken(null), "");
  assert.equal(paymentsMode(cleanMpToken('"TEST-abc"')).allowed, true);
});
test("manifest de assinatura do webhook", () => {
  assert.equal(signatureManifest("ABC", "req1", "1700000000"),
    "id:abc;request-id:req1;ts:1700000000;");
});

test("erro MP capturado sanitizado, sem segredo", () => {
  const e = mpErrorInfo({ message: "Unauthorized use of live credentials",
    error: "unauthorized", status: 401,
    cause: [{ code: 2129, description: "token TEST-abc123 de x@y.com recusado" }] }, 401);
  assert.equal(e.status, 401); assert.equal(e.code, "2129");
  assert.match(e.detail, /2129: token \[token\] de \[email\] recusado/);
  assert.doesNotMatch(JSON.stringify(e), /TEST-abc|x@y/);
  assert.deepEqual(mpErrorInfo({}, 502),
    { status: 502, code: "", message: "", detail: "" });
  assert.equal(mpErrorInfo({ message: "a".repeat(500) }, 400).message.length, 200);
});

test("sandbox usa comprador de teste; produção usa e-mail real", () => {
  assert.equal(payerEmailForMode("sandbox", "real@exemplo.com",
    " test_user_1@testuser.com "), "test_user_1@testuser.com");
  assert.equal(payerEmailForMode("sandbox", "real@exemplo.com",
    '"TEST_USER_2@TESTUSER.COM"'), "test_user_2@testuser.com");
  assert.equal(payerEmailForMode("sandbox", "real@exemplo.com", ""),
    "real@exemplo.com");
  assert.equal(payerEmailForMode("sandbox", "real@exemplo.com", "sem-arroba"),
    "real@exemplo.com");
  assert.equal(payerEmailForMode("production", "real@exemplo.com",
    "test_user_1@testuser.com"), "real@exemplo.com");
  assert.equal(payerEmailForMode("production", null, "t@testuser.com"), undefined);
});

import { buildPixOrderPayload, extractPixOrder, normalizeMpOrder,
  isMpOrderId, centsToAmount } from "../supabase/functions/_shared/payments.ts";

test("Pix Orders API: payload sandbox com APRO e valor string", () => {
  const p = buildPixOrderPayload({ orderId: "ord-1", amountCents: 999,
    payerEmail: "test_user_1@testuser.com", mode: "sandbox",
    description: "MaxFlix TV Mensal" });
  assert.equal(p.type, "online");
  assert.equal(p.external_reference, "ord-1");
  assert.equal(p.total_amount, "9.99");
  assert.equal(p.payer.first_name, "APRO");
  assert.deepEqual(p.transactions.payments[0],
    { amount: "9.99", payment_method: { id: "pix", type: "bank_transfer" } });
  assert.equal(centsToAmount(8990), "89.90");
});

test("Pix Orders API: produção nunca manda APRO", () => {
  const p = buildPixOrderPayload({ orderId: "ord-1", amountCents: 2690,
    payerEmail: "real@exemplo.com", mode: "production" });
  assert.equal(p.payer.first_name, undefined);
  assert.equal(p.total_amount, "26.90");
});

const mpOrder = (status, detail) => ({
  id: "ORD01JP84C939T20S0P1DN382FQ6K", type: "online",
  external_reference: "ord-1", total_amount: "9.99", country_code: "BRA",
  user_id: "999", status, status_detail: detail,
  last_updated_date: "2026-12-30T06:00:00Z",
  transactions: { payments: [{ id: "PAY01JP84C939T20S0P1DN6FCMWQC",
    amount: "9.99", status, status_detail: detail,
    payment_method: { id: "pix", type: "bank_transfer",
      qr_code: "000201pix", qr_code_base64: "aW1n",
      ticket_url: "https://www.mercadopago.com.br/sandbox/ticket" } }] },
});

test("Pix Orders API: extrai QR e id ORD da resposta", () => {
  const tx = extractPixOrder(mpOrder("action_required", "waiting_transfer"));
  assert.equal(tx.providerOrderId, "ORD01JP84C939T20S0P1DN382FQ6K");
  assert.equal(tx.qr_code, "000201pix");
  assert.equal(tx.qr_code_base64, "aW1n");
  assert.equal(isMpOrderId(tx.providerOrderId), true);
  assert.equal(isMpOrderId("123456"), false);
});

test("Orders API: action_required pendente, processed/accredited libera", () => {
  const pend = normalizeMpOrder(mpOrder("action_required", "waiting_transfer"));
  assert.equal(pend.status, "pending");
  assert.equal(decideTransition(order(), pend).action, "update");
  const ok = normalizeMpOrder(mpOrder("processed", "accredited"));
  assert.equal(ok.status, "approved");
  assert.equal(ok.transaction_amount, 9.99);
  assert.equal(ok.currency_id, "BRL");
  assert.equal(decideTransition(order(), ok, "999").action, "activate");
  assert.equal(decideTransition(order(), ok, "111").reason, "collector_mismatch");
  const paid = order("paid", { applied_at: "2026-12-30T00:00:00Z" });
  assert.equal(decideTransition(paid, ok).reason, "duplicate_approved");
});

test("Orders API: failed/cancelled/expired não liberam", () => {
  assert.equal(mapStatus("action_required", "waiting_transfer"), "pending");
  assert.equal(mapStatus("processed", "accredited"), "paid");
  assert.equal(mapStatus("failed"), "rejected");
  assert.equal(normalizeMpOrder(mpOrder("failed", "rejected")).status, "rejected");
  assert.equal(decideTransition(order(),
    normalizeMpOrder(mpOrder("cancelled", "expired"))).state, "expired");
});

test("cartão Orders API payload e extração", () => {
  const b=buildCardOrderPayload({orderId:"ord-1",amountCents:999,payerEmail:"buyer@test.com",cardToken:"x".repeat(32),paymentMethodId:"visa",installments:1});
  assert.equal(b.processing_mode,"automatic"); assert.equal(b.total_amount,"9.99");
  assert.deepEqual(b.transactions.payments[0].payment_method,{id:"visa",type:"credit_card",token:"x".repeat(32),installments:1});
  assert.equal(extractCardOrder({id:"ORD1",status:"processed",status_detail:"accredited"}).providerOrderId,"ORD1");
});

test("revendedor preço livre acima da base, divisão 40/60", async () => {
  const { chargeCents, resellerProfitCents, splitResellerSale, validResellerPrice } =
    await import("../supabase/functions/_shared/plans.ts");
  // Sugeridos: lucro = 40% do preço de venda, dono = 60%.
  assert.deepEqual(Object.values(PLANS).map(p =>
    [p.price_cents, p.reseller_price_cents, resellerProfitCents(p)]),
    [[999, 1899, 760], [2690, 4999, 2000], [4990, 8999, 3600], [8990, 15999, 6400]]);
  assert.equal(chargeCents(PLANS.mensal, false), 999);
  assert.equal(chargeCents(PLANS.mensal, true), 1899); // sem preço próprio: sugerido
  assert.equal(chargeCents(PLANS.mensal, true, 2500), 2500); // preço livre dele
  assert.equal(chargeCents(PLANS.mensal, true, 999), 1899); // = base: inválido
  assert.equal(chargeCents(PLANS.mensal, true, 500), 1899); // abaixo: inválido
  assert.equal(validResellerPrice(PLANS.mensal, 1000), true);
  assert.equal(validResellerPrice(PLANS.mensal, 999), false);
  assert.deepEqual(splitResellerSale(2500), { commission_cents: 1000, owner_cents: 1500 });
  assert.deepEqual(splitResellerSale(1899), { commission_cents: 760, owner_cents: 1139 });
});
test("pedido via revendedor aprova no preço livre dele, direto na base", () => {
  const via = order("pending", { expected_cents: 2500, reseller_id: "r1", ref_code: "joao" });
  assert.equal(decideTransition(via, pay("approved",
    { transaction_amount: 25.00 })).action, "activate");
  // Preço acima da base sem revendedor, ou base/abaixo com revendedor: divergência.
  assert.equal(decideTransition(order("pending", { expected_cents: 2500 }),
    pay("approved", { transaction_amount: 25.00 })).reason, "plan_price_mismatch");
  assert.equal(decideTransition(order("pending", { reseller_id: "r1" }),
    pay("approved")).reason, "plan_price_mismatch");
  assert.equal(decideTransition(order("pending",
    { expected_cents: 500, reseller_id: "r1" }),
    pay("approved", { transaction_amount: 5.00 })).reason, "plan_price_mismatch");
});
