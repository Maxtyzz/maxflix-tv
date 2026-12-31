// Busca no APK (print dele 30/12 21:28): digitou "Dragon ball" em
// Series e nada pesquisou. Causa: oninput so ligava depois de
// tmdbItems + ensureCatalog. Agora handler nasce antes dos awaits e
// o catalogo da assinatura carrega atras, sem segurar a pesquisa.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const mount = app.slice(app.indexOf("async function mountShowcase"),
  app.indexOf("async function pageShowcaseDetail"));
test("busca liga antes de carregar vitrine e catalogo", () => {
  assert.ok(mount.indexOf('$("#show-search").oninput') <
    mount.indexOf("items = await tmdbItems(type)"));
  assert.ok(mount.indexOf('$("#show-sort").onchange') <
    mount.indexOf("items = await tmdbItems(type)"));
  assert.doesNotMatch(mount, /await ensureCatalog\(\)/);
  assert.match(mount, /ensureCatalog\(\)\.then/);
});
test("digitado durante o carregamento nao se perde", () => {
  assert.match(mount, /const typed = \$\("#show-search"\)\?\.value\.trim\(\)/);
  assert.match(mount, /dispatchEvent\(new Event\("input"/);
  assert.match(mount, /Pesquisando “\$\{esc\(query\)\}”/);
});
test("cache novo da busca", () => {
  assert.match(sw, /maxflix-v(91-busca-apk|92-botao-diminuir|92-botao-diminuir)/);
});
