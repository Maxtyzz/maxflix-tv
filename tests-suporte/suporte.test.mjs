// Suporte MaxFlix: Muse responde na hora; desconhecido vira chamado.
// Rodar: node --test tests-suporte/suporte.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL(
  "../supabase/functions/suporte/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL(
  "../functions-bundle/suporte.ts", import.meta.url), "utf8");
const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");

// Extrai a lógica pura (regras + answerSupport) e executa de verdade.
const start = src.indexOf("const norm");
const end = src.indexOf("Deno.serve");
const code = src.slice(start, end)
  .replace("type Rule = { topic: string; keys: string[]; answer: string };", "")
  .replace("export const SUPPORT_RULES: Rule[]", "const SUPPORT_RULES")
  .replace("export function answerSupport(raw: string): { topic: string; answer: string; resolved: boolean }",
           "function answerSupport(raw)")
  .replace("let best: Rule | null = null", "let best = null")
  .replace("(s: string)", "(s)");
const answerSupport = new Function(code + "; return answerSupport;")();

test("inline: sem import remoto/relativo, bundle idêntico", () => {
  assert.doesNotMatch(src, /raw\.githubusercontent/);
  assert.doesNotMatch(src, /from\s+["']\.\.?\//);
  assert.equal(bundle, src);
});
test("preços travados na resposta de planos", () => {
  const r = answerSupport("quanto custa o plano?");
  assert.equal(r.topic, "planos");
  for (const p of ["9,99", "26,90", "49,90", "89,90"]) assert.match(r.answer, new RegExp(p));
});
test("pix, cartão, pagou e não liberou", () => {
  assert.equal(answerSupport("como pago no pix?").topic, "pix");
  assert.equal(answerSupport("aceita cartão de crédito?").topic, "cartao");
  assert.equal(answerSupport("já paguei e não liberou").topic, "pagou_nao_liberou");
});
test("canal travando e instalar", () => {
  assert.equal(answerSupport("canal travando muito").topic, "canal_nao_toca");
  assert.equal(answerSupport("como instalar no android?").topic, "instalar");
});
test("desconhecido não inventa: vira chamado aberto", () => {
  const r = answerSupport("qual o sentido da vida?");
  assert.equal(r.resolved, false);
  assert.match(r.answer, /registrada/);
});
test("frontend tem rota, aba e admin de suporte", () => {
  assert.match(app, /"suporte"/);
  assert.match(app, /pageSuporte/);
  assert.match(app, /data-admin-tab="suporte"/);
  assert.match(app, /fn\("suporte"/);
});
