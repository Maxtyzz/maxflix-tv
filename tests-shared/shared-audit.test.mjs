// Auditoria recursiva _shared (30/12/2026) como teste de regressão:
// grafo sem ciclo/import remoto, bundles sincronizados com a fonte e
// cópia inline da criar-checkout idêntica aos helpers de _shared.
// Rodar: node --test tests-shared/shared-audit.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const sharedDir = new URL("supabase/functions/_shared/", root);
const shared = readdirSync(sharedDir).filter(f => f.endsWith(".ts")).sort();

test("_shared: só import relativo ./, sem remoto, sem ciclo", () => {
  const graph = {};
  for (const f of shared) {
    const src = read("supabase/functions/_shared/" + f);
    const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map(m => m[1]);
    for (const i of imports) assert.match(i, /^\.\/[\w-]+\.ts$/, `${f} -> ${i}`);
    graph[f] = imports.map(i => i.slice(2));
  }
  const visit = (n, stack) => {
    assert.ok(!stack.includes(n), "ciclo: " + [...stack, n].join(" -> "));
    for (const d of graph[n] ?? []) visit(d, [...stack, n]);
  };
  for (const f of shared) visit(f, []);
  // Grafo conhecido: payments->plans; apply-payment->plans+payments.
  assert.deepEqual(graph["payments.ts"], ["plans.ts"]);
  assert.deepEqual(graph["apply-payment.ts"].sort(), ["payments.ts", "plans.ts"]);
});

const norm = (t) => t
  .replace(/^\s*import[^\n]*(?:\n[^\n]*from\s+"[^"]+")?;?\s*$/gm, "")
  .replace(/^export (async )?function/gm, "$1function")
  .replace(/^export (const|type|interface)/gm, "$1")
  .split("\n").map(l => l.trimEnd()).filter(l => l.trim()).join("\n");

test("bundles: seção embutida idêntica à fonte _shared/handler", () => {
  const dir = new URL("functions-bundle/", root);
  for (const f of readdirSync(dir).filter(x => x.endsWith(".ts")).sort()) {
    const src = read("functions-bundle/" + f);
    const parts = src.split(/^\/\/ ---- (?:embutido: _shared\/|)([\w./-]+)(?: ----)?$/m);
    if (parts.length < 3) continue; // criar-checkout inline, teste próprio
    for (let i = 1; i < parts.length; i += 2) {
      const name = parts[i], body = parts[i + 1];
      const source = name.includes("/")
        ? read("supabase/functions/" + name)
        : read("supabase/functions/_shared/" + name);
      if (name === "payments.ts" &&
          ["mp-webhook.ts", "status-pagamento.ts"].includes(f)) {
        // Poda conhecida: helpers de cartão não usados nessas funções.
        const pruned = source.split("export function buildCardOrderPayload")[0];
        assert.equal(norm(body), norm(pruned), `${f}:${name}`);
      } else {
        assert.equal(norm(body), norm(source), `${f}:${name}`);
      }
    }
  }
});

function fnBody(src, name) {
  const i = src.search(new RegExp(`(?:export )?function ${name}\\b`));
  assert.ok(i >= 0, name);
  let depth = 0, started = false;
  for (let j = src.indexOf("{", i); j < src.length; j++) {
    if (src[j] === "{") { depth++; started = true; }
    if (src[j] === "}" && --depth === 0 && started)
      return src.slice(i, j + 1).replace(/^export /, "").replace(/\s+/g, " ");
  }
  throw new Error("sem fim: " + name);
}

test("criar-checkout inline: helpers idênticos a _shared/payments.ts", () => {
  const payments = read("supabase/functions/_shared/payments.ts");
  const checkout = read("supabase/functions/criar-checkout/index.ts");
  for (const fn of ["cleanMpToken", "paymentsMode", "payerEmailForMode",
    "mpErrorInfo", "centsToAmount", "buildPixOrderPayload",
    "extractPixOrder", "buildCardOrderPayload", "extractCardOrder"])
    assert.equal(fnBody(checkout, fn), fnBody(payments, fn), fn);
  const prices = (t) => [...t.matchAll(/price_cents: (\d+)/g)].map(m => m[1]);
  assert.deepEqual(prices(checkout),
    prices(read("supabase/functions/_shared/plans.ts")));
});
