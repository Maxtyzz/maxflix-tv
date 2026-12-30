// Site leve: admin/guia não desenham milhares de linhas de uma vez,
// busca com debounce, HLS só no play e catálogo sem RPC por canal.
// Rodar: node --test tests-catalogo/site-leve.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const html = readFileSync(new URL(
  "../maxflix-publish/index.html", import.meta.url), "utf8");
const css = readFileSync(new URL(
  "../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL(
  "../maxflix-publish/sw.js", import.meta.url), "utf8");
const catalogo = readFileSync(new URL(
  "../functions-bundle/catalogo.ts", import.meta.url), "utf8");

test("abertura leve: sem HLS na página, scripts defer em ordem", () => {
  assert.doesNotMatch(html, /<script src="assets\/hls\.min\.js"/);
  assert.match(html, /supabase-js@2" defer/);
  assert.match(html, /assets\/config\.js\?v=[^"]*" defer/);
  assert.match(html, /assets\/app\.js\?v=[^"]*" defer/);
  assert.match(app, /function ensureHls\(\)/);
  assert.doesNotMatch(sw, /hls\.min\.js/);
});

test("admin desenha 60 por vez, relatório sob demanda, busca debounce", () => {
  assert.match(app, /let adminShown = 60/);
  assert.match(app, /data-admin-more/);
  assert.match(app, /load-import-report/);
  assert.doesNotMatch(app, /mountImportAdmin\(\$\("#import-admin"\)\)/);
  assert.match(app, /admin-channel-search"\)\.oninput = debounce/);
  // planos/permissões em paralelo, só colunas usadas
  assert.match(app, /material_plans"\)\.select\("material_id,plan_id"\)/);
  assert.doesNotMatch(app, /material_plans"\)\.select\("\*"\)/);
});

test("guia desenha 200 por vez e clique não redesenha tudo", () => {
  assert.match(app, /let shownLimit = 200/);
  assert.match(app, /data-tv-more/);
  assert.match(app, /e\._search/);
  assert.match(app, /cat-search"\)\.oninput = debounce/);
  assert.doesNotMatch(app, /updateInfo\(e\); draw\(\);/);
  assert.match(css, /\.tv-row,\.import-item\{content-visibility:auto/);
});

test("catálogo: acesso em lote, sem RPC por canal no caminho normal", () => {
  assert.match(catalogo, /Acesso em lote \(3 consultas\)/);
  assert.match(catalogo, /from\("subscriptions"\)\.select\("plan_id"\)/);
  assert.match(catalogo, /permSet\.has\(id\)/);
  // RPC antiga só como fallback se faltar tabela
  assert.ok(catalogo.indexOf("rpc(\"can_access_material\"") >
    catalogo.indexOf("Acesso em lote"));
});
