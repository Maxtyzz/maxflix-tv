// Sem opção de verificados: nada de bolinha cinza, selo online/offline,
// filtro "Só online", botão verificar ou verificação automática na interface.
// Rodar: node --test tests-catalogo/sem-verificacao.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL(
  "../maxflix-publish/assets/style.css", import.meta.url), "utf8");

test("guia de canais sem bolinha nem filtro de verificados", () => {
  assert.doesNotMatch(app, /tv-dot|cat-avail|Só online|Disponibilidade a verificar/);
  assert.doesNotMatch(css, /\.tv-dot|\.avail(?:-off|-unknown)?\{/);
  // busca, guias e favoritar continuam
  assert.match(app, /id="cat-search"/);
  assert.match(app, /data-tv-fav/);
});

test("admin sem verificar transmissões, stats online/offline ou revalidar", () => {
  assert.doesNotMatch(app, /verifyChannels|channels-verify|data-verify|data-imp-revalidate/);
  assert.doesNotMatch(app, /Verificar transmissões|Verificação automática|nunca verificado/);
  assert.doesNotMatch(app, /<small>Online<\/small>|<small>Offline<\/small>/);
  assert.doesNotMatch(app, /name="verify_after"|name="interval"/);
  // demo padrão e tirar do invisível continuam
  assert.match(app, /Salvar demo padrão/);
  assert.match(app, /activate-pending-all/);
});

test("troca automática de fonte continua (sem depender de verificação)", () => {
  assert.match(app, /source_count/);
  assert.match(app, /⇄ Fonte/);
});
