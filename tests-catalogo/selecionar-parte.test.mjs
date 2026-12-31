// Selecionar a parte que quer assistir (foto 30/12 17:37): barra propria
// sempre visivel no player de filme/serie e no catalogo, clicar/arrastar
// pula para o ponto; ao vivo (duration Infinity) fica escondida.
// Rodar: node --test tests-catalogo/selecionar-parte.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL(
  "../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL(
  "../maxflix-publish/sw.js", import.meta.url), "utf8");

test("barra de selecionar parte existe e pula no clique/arrasto", () => {
  assert.match(app, /function mountSeekBar\(video\)/);
  assert.match(app, /Selecionar a parte que quer assistir/);
  assert.match(app, /video\.currentTime = target/);
  assert.match(app, /data-seek-back/);
  assert.match(app, /data-seek-fwd/);
});

test("so aparece com duracao finita (ao vivo escondida)", () => {
  assert.match(app, /Number\.isFinite\(video\.duration\)/);
  assert.match(app, /bar\.hidden = true/);
});

test("montada no player de filme/serie e no catalogo", () => {
  assert.match(app, /mountSeekBar\(v\)/);
  assert.match(app, /mountSeekBar\(\$\("#player"\)\)/);
  assert.match(css, /\.seekbar\{position:absolute/);
  assert.match(sw, /maxflix-v(?:6[4-9]|7[0-9]|8[0-9]|9[0-9]|10[0-9]|11[0-9])-/);
});
