// Busca no site (print dele 30/12 21:49): digitou "Dragon ball" em
// Series no navegador e a tela seguiu "Catalogos dos addons" com os
// populares. Correcoes: cabecalho de resultados imediato ao digitar e
// antes de carregar addons, cache de metas sem signal de quem chamou
// (abort nao envenena a proxima pesquisa) e re-render inicial do
// perfil preservando o texto digitado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
test("cabecalho de resultados antes de carregar os addons", () => {
  const mount = app.slice(app.indexOf("async function mountAddonCatalog"));
  assert.ok(mount.indexOf("Resultados para") <
    mount.indexOf("await loadAddons()"));
});
test("digitar reage na hora e invalida populares em voo", () => {
  assert.match(app, /if \(query\.length >= 2\) \{ addonCatalogSeq\+\+;/);
  assert.match(app, /Pesquisando…<\/p><\/div>`; \}/);
});
test("cache de metas nao herda abort de quem chamou", () => {
  assert.match(app, /addonCached\(addonMetasCache, key,\s*\n\s*async \(\) => \(await addonFetch\(a, path\)\)\.metas/);
  assert.doesNotMatch(app, /await addonFetch\(a, path, signal\)/);
});
test("re-render inicial preserva busca digitada", () => {
  assert.match(app, /const typed = \(\$\("#show-search"\)\?\.value \|\| \$\("#cat-search"\)\?\.value/);
  assert.match(app, /if \(typed\) pendingSearch = typed;/);
});
test("cache v96 busca site", () => {
  assert.match(sw, /maxflix-(?:v9[6-9]|v10[0-9]|v11[0-9])-/);
});
