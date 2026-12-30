// Sem a guia "Configurações avançadas > Direitos de distribuição" na
// importação M3U (pedido dele na foto: "essa guia ainda ta").
// A licença por fornecedor continua no servidor: fornecedor já autorizado
// publica sozinho; fornecedor novo entra pendente e ativa pelo botão
// "tirar do invisível" em Canais premium.
// Rodar: node --test tests-catalogo/sem-guia-direitos.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL(
  "../maxflix-publish/assets/style.css", import.meta.url), "utf8");

test("formulário M3U sem guia de direitos/configurações avançadas", () => {
  assert.doesNotMatch(app, /Configurações avançadas|distribution-rights|import-advanced/);
  assert.doesNotMatch(app, /id="license-reuse"|name="license_reuse"/);
  assert.doesNotMatch(css, /\.admin-advanced/);
  // importação continua inteira: várias listas, fornecedor, EPG, substituir
  assert.match(app, /Colocar listas M3U \(várias ao mesmo tempo\)/);
  assert.match(app, /name="provider"/);
  assert.match(app, /name="epg_url"/);
  assert.match(app, /Importar todas as listas/);
});

test("payload sem confirmação manual; ativação segue no admin", () => {
  assert.match(app, /rights_confirmed: false, license_note: ""/);
  // tirar do invisível/ativar todos continua disponível
  assert.match(app, /activate-pending-all/);
});
