// Qualidade/audio escondidos no canto inferior direito (30/12 22:03):
// foto dele no Cartoon Network com "Qualidade: Auto" e
// "Audio: undefined a1" grandes no topo direito, cobrindo o video.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("qualidade/audio no canto inferior direito, nao no topo", () => {
  const rule = css.match(/\.universal-controls\{([^}]*)\}/)[1];
  assert.match(rule, /right:10px/);
  assert.match(rule, /bottom:10px/);
  assert.match(rule, /top:auto/);
  assert.doesNotMatch(rule, /top:10px/);
  // fileirinha compacta, nao coluna larga (select generico e width:100%)
  assert.match(css, /\.universal-controls select,\.universal-controls button\{width:auto/);
});

test("escondidos/discretos: acendem no hover e no foco", () => {
  assert.match(css, /\.universal-controls\{[^}]*opacity:\.38/);
  assert.match(css, /\.universal-controls:hover,\.universal-controls:focus-within\{opacity:1\}/);
  // toque (celular/TV sem mouse): visivel o bastante pra tocar
  assert.match(css, /@media\(hover:none\)\{\.universal-controls\{opacity:\.72\}\}/);
});

test("nao cobre barra de selecionar parte nem botao tela cheia da ficha", () => {
  assert.match(css, /\.player-wrap:has\(>\.seekbar:not\(\[hidden\]\)\) \.universal-controls\{bottom:66px\}/);
  assert.match(css, /\.cine-player \.universal-controls\{right:158px;bottom:74px\}/);
  assert.match(css, /\.stream-player-box:fullscreen \.universal-controls\{right:16px;bottom:72px\}/);
});

test("audio sem nome nao mostra 'undefined a1'", () => {
  const start = app.indexOf("function trackName(");
  assert.ok(start >= 0);
  let depth = 0; const open = app.indexOf("{", start);
  let end = open;
  for (let j = open; j < app.length; j++) {
    if (app[j] === "{") depth++;
    if (app[j] === "}" && --depth === 0) { end = j; break; }
  }
  const trackName = new Function(
    app.slice(start, end + 1) + "; return trackName;")();
  assert.equal(trackName({ name: "undefined a1" }, 0), "1");
  assert.equal(trackName({ name: "undefined", lang: "pt" }, 0), "pt");
  assert.equal(trackName({ name: "Português" }, 0), "Português");
  assert.equal(trackName({}, 1), "2");
  assert.match(app, /"Áudio: " \+ trackName\(t, i\)/);
});

test("cache v98 qualidade audio", () => {
  assert.match(sw, /maxflix-(?:v9[8-9]|v10[0-9]|v11[0-9])-/);
});
