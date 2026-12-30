// Histórico de pagamentos recolhido: guia de minimizar fechada por padrão,
// pra tabela enorme não empurrar o painel admin (addons) pra baixo.
// Rodar: node --test tests-catalogo/historico-minimizar.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL(
  "../maxflix-publish/assets/style.css", import.meta.url), "utf8");

test("histórico entra em details fechado, com contagem e dica de minimizar", () => {
  assert.match(app, /<details class="pay-history-box">/);
  assert.doesNotMatch(app, /<details class="pay-history-box" open/);
  assert.match(app, /Histórico de pagamentos <small>\(\$\{data\.length\}\)<\/small>/);
  assert.match(app, /clique para abrir \/ minimizar/);
  // título antigo solto (tabela sempre aberta) não volta
  assert.doesNotMatch(app, /<h3 style="margin-top:30px">Histórico de pagamentos<\/h3>/);
});

test("aberto, histórico rola dentro da caixa sem crescer a página", () => {
  assert.match(app, /table-wrap pay-history-scroll/);
  assert.match(css, /\.pay-history-scroll\{max-height:320px;overflow:auto/);
  assert.match(css, /\.pay-history-box\[open\]>summary::after/);
});

test("status de pagamento pendente continua fora da guia, sempre visível", () => {
  const pend = app.indexOf('id="pay-status"');
  const box = app.indexOf('class="pay-history-box"');
  assert.ok(pend > -1 && box > pend);
});
