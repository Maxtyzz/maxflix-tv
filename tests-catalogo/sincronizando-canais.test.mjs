// Sincronizando canais (30/12 22:06): antes da grade chegar a guia
// so tem os 2 demos e o contador mostrava "2", parecendo o total.
// Agora mostra circulo girando + "Sincronizando canais..." no lugar
// do numero, ate a quantidade real (2222+) chegar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("contador nasce sincronizando, nao com numero", () => {
  assert.match(app, /id="tv-count"><span class="tv-sync"><span class="tv-spinner"/);
  assert.match(app, /Sincronizando canais…<\/span><\/b>/);
  assert.doesNotMatch(app, /id="tv-count">0<\/b>/);
});

test("sem grade carregada, numero nao aparece; com grade, total real", () => {
  const start = app.indexOf("function setTvCount(");
  assert.ok(start >= 0);
  const body = app.slice(start, app.indexOf("function drawGuides()", start));
  assert.match(body, /if \(!loaded\)/);
  assert.match(body, /tv-spinner/);
  assert.match(body, /Sincronizando canais…/);
  assert.match(body, /t\.textContent = ""/);
  assert.match(body, /c\.textContent = countText/);
  // draw usa o helper (nao escreve o numero direto)
  assert.match(app, /setTvCount\(filtered\.length,/);
  assert.doesNotMatch(app, /\$\("#tv-count"\)\.textContent = filtered\.length/);
});

test("circulo girando de verdade no CSS", () => {
  assert.match(css, /\.tv-spinner\{[^}]*border-radius:50%/);
  assert.match(css, /\.tv-spinner\{[^}]*border-top-color:#2dd4bf/);
  assert.match(css, /\.tv-spinner\{[^}]*animation:tvspin \.8s linear infinite/);
  assert.match(css, /@keyframes tvspin\{to\{transform:rotate\(360deg\)\}\}/);
});

test("cache v99 sincronizando canais", () => {
  assert.match(sw, /maxflix-v99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
