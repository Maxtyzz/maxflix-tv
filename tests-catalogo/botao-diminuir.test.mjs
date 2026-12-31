// Botao "Diminuir tela" enorme (foto 30/12 21:40): na ficha o botao
// fica em bottom:74px (.cine-player); em tela cheia a regra punha
// top:16px sem limpar o bottom, entao ele esticava a tela inteira.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
test("fullscreen limpa bottom/left/tamanho do botao diminuir", () => {
  assert.match(css, /\.stream-player-box:fullscreen \[data-stream-fs\]\{position:fixed;top:16px;right:16px;bottom:auto;left:auto;width:auto;height:auto;/);
  assert.match(css, /\.embed-wrap:fullscreen \.fs-exit-overlay\{[^}]*bottom:auto;left:auto;width:auto;height:auto;/);
});
test("botao na ficha continua embaixo, tamanho normal", () => {
  assert.match(css, /\.cine-player \[data-stream-fs\]\{position:absolute;right:14px;bottom:74px;/);
  assert.match(sw, /maxflix-(?:v9[2-9]|v10[0-9]|v11[0-9])-/);
});
