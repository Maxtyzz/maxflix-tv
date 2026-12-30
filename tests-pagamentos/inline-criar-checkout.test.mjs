// Regressão 30/12/2026: deploy da criar-checkout falhou com
// "Module not found" por import remoto do GitHub. A função é inline:
// sem import remoto, sem import relativo, idêntica no bundle.
// Rodar: node --test tests-pagamentos/inline-criar-checkout.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL(
  "../supabase/functions/criar-checkout/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL(
  "../functions-bundle/criar-checkout.ts", import.meta.url), "utf8");

test("criar-checkout inline: sem import remoto nem relativo", () => {
  assert.doesNotMatch(src, /raw\.githubusercontent/);
  assert.doesNotMatch(src, /from\s+["']https?:\/\//);
  assert.doesNotMatch(src, /from\s+["']\.\.?\//);
  const imports = [...src.matchAll(/^\s*import[^\n]*from\s+"([^"]+)"/gm)]
    .map(m => m[1]);
  assert.deepEqual(imports, ["jsr:@supabase/supabase-js@2"]);
});

test("bundle criar-checkout idêntico à fonte inline", () => {
  assert.equal(bundle, src);
});

test("planos, Deno.serve, token do env e Orders API preservados", () => {
  for (const cents of [999, 2690, 4990, 8990])
    assert.match(src, new RegExp(`price_cents: ${cents}`));
  assert.match(src, /Deno\.serve\(/);
  assert.match(src, /Deno\.env\.get\("MP_ACCESS_TOKEN"\)/);
  assert.match(src, /https:\/\/api\.mercadopago\.com\/v1\/orders/);
  assert.match(src, /"X-Idempotency-Key": order\.id/);
  assert.match(src, /payment_method: \{ id: "pix", type: "bank_transfer" \}/);
  assert.match(src, /type:"credit_card",token:opts\.cardToken/);
  assert.doesNotMatch(src, /(TEST|APP_USR)-[A-Za-z0-9._-]{10,}/);
});
