// Plataformas + demo (30/12 22:18): tela de streaming (Netflix etc.)
// ficava no esqueleto "Carregando titulos..." sem nunca carregar, e a
// secao "Demonstracao gratuita de 60 segundos" da home saiu (ja existe
// o teste gratis de 1 hora).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const plat = app.slice(app.indexOf("async function platformTitles"),
  app.indexOf("const LANG_LABELS"));

test("addon da plataforma nao usa variavel signal inexistente", () => {
  // Era o bug: addonManifest(a, signal) com signal nao definido lancava
  // ReferenceError, caia no catch silencioso e nenhum addon contribuia.
  assert.doesNotMatch(plat, /addonManifest\(a, signal\)/);
  assert.match(plat, /const manifest = await addonManifest\(a\);/);
});

test("fontes em paralelo com prazo: sem esqueleto eterno", () => {
  assert.match(plat, /platformTimeout\(fromTmdb\(\), 9000, empty\)/);
  assert.match(plat, /platformTimeout\(fromAddons\(\), 12000, empty\)/);
  assert.match(plat, /platformTimeout\(fromCatalog\(\), 12000, empty\)/);
  // mount cai no vazio honesto se algo lancar, nao fica carregando
  assert.match(app, /try \{ \(\{ items, usedAddons \} = await platformTitles\(platform\)\); \}/);
});

test("platformTimeout devolve fallback quando a fonte trava", async () => {
  const src = app.slice(app.indexOf("const platformTimeout"),
    app.indexOf("async function platformTitles"));
  const platformTimeout = new Function(src + "; return platformTimeout;")();
  assert.equal(await platformTimeout(new Promise(() => {}), 20, "vazio"), "vazio");
  assert.equal(await platformTimeout(Promise.resolve("ok"), 1000, "vazio"), "ok");
  assert.equal(await platformTimeout(Promise.reject(new Error("x")), 1000, "vazio"), "vazio");
});

test("home sem demonstracao de 60s; teste de 1 hora continua", () => {
  assert.doesNotMatch(app, /home-demo/);
  assert.doesNotMatch(app, /Demonstração gratuita de \$\{DEMO_SECONDS\} segundos/);
  assert.match(app, /EXPERIMENTE 1 HORA GRÁTIS/);
});

test("cache v100 plataformas demo", () => {
  assert.match(sw, /maxflix-v(100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna)/);
});
