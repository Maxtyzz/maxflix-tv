// Plataformas centradas (30/12 22:31): print dele da secao
// "Plataformas de streaming" — 4 cards em cima e 3 embaixo encostados
// na esquerda; pedido: "deixa centralizado os 3 de baixo". A grade
// vira flex com justify-content:center e teto de largura por card
// (1/4 da fileira), entao a ultima fileira centra com o mesmo tamanho
// dos de cima, sem esticar. Responsivo: 3 por fileira ate 1250px,
// 2 ate 900px (ultimo centrado) e 1 ate 480px.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("grade de plataformas centraliza a ultima fileira", () => {
  assert.match(css, /\.platform-grid\{display:flex;flex-wrap:wrap;justify-content:center;gap:16px\}/);
  assert.doesNotMatch(css, /\.platform-grid\{display:grid/);
});

test("card mantem tamanho da fileira de cima, sem esticar", () => {
  assert.match(css, /\.platform-card\{flex:1 1 300px;max-width:calc\(\(100% - 48px\)\/4\)/);
  assert.match(css, /@media\(max-width:1250px\)\{\s*\.platform-card\{max-width:calc\(\(100% - 32px\)\/3\)\}/);
  assert.match(css, /\.platform-card\{flex-basis:calc\(\(100% - 12px\)\/2\);/);
  assert.match(css, /@media\(max-width:480px\)\{\.platform-card\{flex-basis:100%;max-width:100%\}\}/);
});

test("cache v104 plataformas centradas", () => {
  assert.match(sw, /maxflix-v1(0[456789]|1[0123456789])-(plataformas-centradas|player-pc|embed-player|overlay-apk|fontes-rapidas|tv-rapido|player-desktop|extensao-auto|auto-site|history-pc|windows-libvlc|tela-preta|layout-sem-rolagem|desktop-inicio|versoes-atuais|interface-moderna)/);
});
