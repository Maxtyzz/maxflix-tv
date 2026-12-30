// Testes sandbox da lógica de pagamentos (sem rede, sem produção).
// Rodar: node --test tests-pagamentos/
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLANS } from "../supabase/functions/_shared/plans.ts";
import { mapStatus, decideTransition, computeFees, renewalExpiry,
  paymentsMode, signatureManifest, mpErrorInfo, cleanMpToken, payerEmailForMode } from "../supabase/functions/_shared/payments.ts";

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
